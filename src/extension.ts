import * as vscode from 'vscode';
import { exec } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';

/**
 * Activate the extension
 */
export function activate(context: vscode.ExtensionContext) {
  // Diagnostic collection to show warnings and suggestions
  const diagCollection = vscode.languages.createDiagnosticCollection('secureCode');
  context.subscriptions.push(diagCollection);

  // Path to bundled Semgrep rules
  const rulesPath = path.join(context.extensionPath, 'semgrep-rules', 'rules.yml');

  // Track warning counts per file for repeated insecure code
  const fileWarnings: Record<string, number> = {};

  // Functions considered sensitive (authorization checks required)
  const sensitiveFunctions = [
    'deleteUser', 'transferFunds', 'updatePassword', 'adminAction',
    'delete_user', 'transfer_funds', 'update_password', 'admin_action'
  ];

  /**
   * Enhance developer prompt with security requirements
   * @param prompt original prompt
   */
  function enrichPrompt(prompt: string) {
    const enrichmentLines = [
      '',
      '--- SECURITY REQUIREMENTS (added by SecureCode) ---',
      '- Do not include hardcoded secrets; use environment variables or secret stores.',
      '- Add explicit authorization checks for sensitive routes/functions.',
      '- Avoid pinned/outdated vulnerable dependencies.',
      '- Add input validation and logging where appropriate.',
      '--------------------------------------------------',
      ''
    ].join('\n');

    return prompt + '\n' + enrichmentLines;
  }

  /**
   * Run Semgrep scan on a single document
   */
  function runSemgrepForDocument(doc: vscode.TextDocument) {
    if (!fs.existsSync(rulesPath)) {
      vscode.window.showErrorMessage('Semgrep rules not found (semgrep-rules/rules.yml).');
      return;
    }

    const cmd = `semgrep --config ${JSON.stringify(rulesPath)} --json ${JSON.stringify(doc.fileName)}`;
    exec(cmd, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && (!stdout || stdout.trim().length === 0)) {
        vscode.window.showErrorMessage('Semgrep error. Make sure semgrep is installed: pip install semgrep');
        console.error('Semgrep stderr:', stderr || err);
        return;
      }

      let parsed: any;
      try { parsed = JSON.parse(stdout || '{}'); } 
      catch (e) { console.error('Failed to parse Semgrep output', e); return; }

      let diagnostics: vscode.Diagnostic[] = [];
      const results = parsed.results || [];

      // Convert Semgrep results to VSCode diagnostics
      for (const r of results) {
        const start = r.start || (r.extra && r.extra.start);
        const end = r.end || (r.extra && r.extra.end);
        if (!start || !end) continue;

        const range = new vscode.Range(
          Math.max(0, (start.line || 1) - 1),
          Math.max(0, (start.col || 1) - 1),
          Math.max(0, (end.line || 1) - 1),
          Math.max(0, (end.col || 1) - 1)
        );

        const message = (r.extra && r.extra.message) || r.message || 'Security issue found';
        const diag = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Warning);
        diag.source = 'SecureCode';
        // @ts-ignore
        diag.code = r.check_id || (r.extra && r.extra.id) || 'semgrep';
        diagnostics.push(diag);
      }

      // Add custom logic to detect sensitive functions not caught by Semgrep
      diagnostics = enhanceDiagnosticsWithLogic(doc, diagnostics);

      // Track repeated insecure code
      trackWarningTrend(doc.uri, diagnostics.length);

      // Show diagnostics in VSCode
      diagCollection.set(doc.uri, diagnostics);
    });
  }

  /**
   * Custom logic to detect sensitive functions without explicit auth
   */
  function enhanceDiagnosticsWithLogic(doc: vscode.TextDocument, diagnostics: vscode.Diagnostic[]) {
    const text = doc.getText();
    sensitiveFunctions.forEach(fn => {
      const regex = new RegExp(`\\b${fn}\\(`, 'g');
      let match;
      while ((match = regex.exec(text)) !== null) {
        const startPos = doc.positionAt(match.index);
        const range = new vscode.Range(startPos, startPos.translate(0, fn.length));
        const alreadyFlagged = diagnostics.some(d => d.range.contains(startPos));
        if (!alreadyFlagged) {
          const diag = new vscode.Diagnostic(range, `Function "${fn}" may require authorization check`, vscode.DiagnosticSeverity.Warning);
          diag.source = 'SecureCodeLogic';
          diagnostics.push(diag);
        }
      }
    });
    return diagnostics;
  }

  /**
   * Track repeated warnings and show user notification
   */
  function trackWarningTrend(uri: vscode.Uri, newIssues: number) {
    const key = uri.toString();
    fileWarnings[key] = (fileWarnings[key] || 0) + newIssues;
    if (fileWarnings[key] > 3) {
      vscode.window.showWarningMessage('You keep adding potentially insecure code. Consider reviewing your code.');
    }
  }

  /**
   * Quick Fix Provider
   * Suggest fixes for hardcoded secrets and missing authorization
   */
  class QuickFixProvider implements vscode.CodeActionProvider {
    public static providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

    provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
      const actions: vscode.CodeAction[] = [];

      for (const diagnostic of context.diagnostics) {
        const msg = diagnostic.message.toLowerCase();

        // Quick fix for hardcoded secrets
        if (diagnostic.source === 'SecureCode' && msg.includes('hardcod')) {
          const title = 'Replace hardcoded secret with environment variable';
          const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
          action.command = {
            title,
            command: 'secureCode.applyQuickFix',
            arguments: [document.uri, diagnostic.range, document.languageId]
          };
          action.diagnostics = [diagnostic];
          actions.push(action);
        }

        // Show authorization fix instructions
        if (diagnostic.message.toLowerCase().includes('missing authorization') || diagnostic.source === 'SecureCodeLogic') {
          const title = 'Show recommended authorization check';
          const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
          action.diagnostics = [diagnostic];
          action.command = {
            title,
            command: 'secureCode.showAuthQuickFixInstruction',
            arguments: [document.uri, diagnostic.range, document.languageId]
          };
          actions.push(action);
        }
      }

      return actions;
    }
  }

  // Register Quick Fix provider
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, new QuickFixProvider(), {
      providedCodeActionKinds: QuickFixProvider.providedCodeActionKinds
    })
  );

  /**
   * Command: Apply quick fix (automatic for Python secrets)
   */
  context.subscriptions.push(vscode.commands.registerCommand('secureCode.applyQuickFix', async (uri: vscode.Uri, rangeObj: any, languageId: string) => {
    try {
      let range: vscode.Range;
      if (rangeObj instanceof vscode.Range) {
        range = rangeObj;
      } else {
        const s = rangeObj.start || rangeObj;
        const e = rangeObj.end || rangeObj;
        range = new vscode.Range(new vscode.Position(s.line, s.character || s.col || 0), new vscode.Position(e.line, e.character || e.col || 0));
      }

      const doc = await vscode.workspace.openTextDocument(uri);

      // Automatic fix only for Python hardcoded secrets
      let replacement = '<ENV_SECRET>';
      if (languageId.startsWith('python')) replacement = 'os.environ.get("SECRET_KEY")';
      else replacement = 'process.env.SECRET_KEY'; // JS/TS manual guidance

      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, range, replacement);
      const success = await vscode.workspace.applyEdit(edit);
      if (success) {
        await doc.save();
        runSemgrepForDocument(await vscode.workspace.openTextDocument(uri));
        vscode.window.showInformationMessage('Quick fix applied and file rescanned.');
      } else {
        vscode.window.showErrorMessage('Failed to apply quick fix.');
      }
    } catch (e) {
      console.error('applyQuickFix error', e);
      vscode.window.showErrorMessage('Error applying quick fix: ' + String(e));
    }
  }));

  /**
   * Command: Show recommended authorization fix
   */
  context.subscriptions.push(vscode.commands.registerCommand('secureCode.showAuthQuickFixInstruction', async (uri, range, languageId) => {
    const msg = languageId.startsWith('py')
      ? 'Wrap function body with: if not current_user.is_admin: raise Exception("Unauthorized")'
      : 'Wrap function body with: if (!currentUser.isAdmin) throw new Error("Unauthorized");';
    vscode.window.showInformationMessage(msg);
  }));

  /**
   * Command: Manual scan of active file
   */
  context.subscriptions.push(vscode.commands.registerCommand('secureCode.runScan', () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showInformationMessage('Open a file to scan with Semgrep.');
      return;
    }
    runSemgrepForDocument(editor.document);
    vscode.window.showInformationMessage('Semgrep scan triggered for current file.');
  }));

  /**
   * Command: Enhance prompt manually (reliable)
   */
  context.subscriptions.push(vscode.commands.registerCommand('secureCode.enhancePrompt', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const userPrompt = await vscode.window.showInputBox({ prompt: 'Enter your developer prompt (short)' });
    if (!userPrompt) return;

    const enrichedPrompt = enrichPrompt(userPrompt);

    await editor.edit(editBuilder => {
      const sel = editor.selection;
      if (sel.isEmpty) editBuilder.insert(sel.start, enrichedPrompt);
      else editBuilder.replace(sel, enrichedPrompt);
    });

    vscode.window.showInformationMessage('Prompt enhanced with security instructions!');
  }));

  /**
   * Optional: Enhance Copilot prompts automatically
   * Detect changes including "Copilot:" or TODO comments
   */
  vscode.workspace.onDidChangeTextDocument((event) => {
    const doc = event.document;
    for (const change of event.contentChanges) {
      if (change.text.includes('Copilot:') || change.text.includes('TODO:')) {
        const enriched = enrichPrompt(change.text);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(doc.uri, new vscode.Range(change.range.start, change.range.end), enriched);
        vscode.workspace.applyEdit(edit);
      }
    }
  });

  // Initial scan of all visible editors
  for (const editor of vscode.window.visibleTextEditors) {
    runSemgrepForDocument(editor.document);
  }

  console.log('Secure Code Assistant activated');
}

/**
 * Deactivate extension
 */ 
export function deactivate() {}