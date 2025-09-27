"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.deactivate = exports.activate = void 0;
const vscode = __importStar(require("vscode"));
const child_process_1 = require("child_process");
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
function activate(context) {
    const diagCollection = vscode.languages.createDiagnosticCollection('secureCode');
    context.subscriptions.push(diagCollection);
    // Path to bundled rules
    const rulesPath = path.join(context.extensionPath, 'semgrep-rules', 'rules.yml');
    // Utility: run semgrep for a single file
    function runSemgrepForDocument(doc) {
        if (!fs.existsSync(rulesPath)) {
            vscode.window.showErrorMessage('Semgrep rules not found in extension (semgrep-rules/rules.yml).');
            return;
        }
        // ensure semgrep installed
        const cmd = `semgrep --config ${JSON.stringify(rulesPath)} --json ${JSON.stringify(doc.fileName)}`;
        (0, child_process_1.exec)(cmd, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err && (stdout === null || stdout.trim().length === 0)) {
                // semgrep not installed or failed
                vscode.window.showErrorMessage('Semgrep error. Make sure semgrep is installed and in PATH: pip install semgrep');
                console.error('Semgrep stderr:', stderr || err);
                return;
            }
            let parsed;
            try {
                parsed = JSON.parse(stdout || '{}');
            }
            catch (e) {
                console.error('Failed to parse Semgrep output', e);
                return;
            }
            const results = parsed.results || [];
            const diagnostics = [];
            for (const r of results) {
                // semgrep result objects usually have start/end with line/col and extra.message
                const start = r.start || (r.extra && r.extra.start);
                const end = r.end || (r.extra && r.extra.end);
                if (!start || !end) {
                    continue;
                }
                const startLine = Math.max(0, (start.line || 1) - 1);
                const startCol = Math.max(0, (start.col || 1) - 1);
                const endLine = Math.max(0, (end.line || 1) - 1);
                const endCol = Math.max(0, (end.col || 1) - 1);
                const range = new vscode.Range(startLine, startCol, endLine, endCol);
                const message = (r.extra && r.extra.message) || r.message || 'Security issue found';
                const diag = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Warning);
                diag.source = 'SecureCode';
                // attach the semgrep check id to the diagnostic for later use
                // @ts-ignore
                diag.code = r.check_id || (r.extra && r.extra.id) || 'semgrep';
                diagnostics.push(diag);
            }
            diagCollection.set(doc.uri, diagnostics);
        });
    }
    // Run scan on save
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((doc) => {
        runSemgrepForDocument(doc);
    }));
    // Command: manual scan (active file)
    context.subscriptions.push(vscode.commands.registerCommand('secureCode.runScan', () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showInformationMessage('Open a file to scan with Semgrep.');
            return;
        }
        runSemgrepForDocument(editor.document);
        vscode.window.showInformationMessage('Semgrep scan triggered for current file.');
    }));
    // Command: Enhance Prompt
    context.subscriptions.push(vscode.commands.registerCommand('secureCode.enhancePrompt', async () => {
        const editor = vscode.window.activeTextEditor;
        const userPrompt = await vscode.window.showInputBox({ prompt: 'Enter your developer prompt (short)' });
        if (!userPrompt) {
            return;
        }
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
        const enriched = userPrompt + '\n' + enrichmentLines;
        if (editor) {
            await editor.edit(editBuilder => {
                const sel = editor.selection;
                if (sel.isEmpty) {
                    editBuilder.insert(sel.start, enriched);
                }
                else {
                    editBuilder.replace(sel, enriched);
                }
            });
            vscode.window.showInformationMessage('Prompt enriched and inserted into editor.');
        }
        else {
            // fallback display
            vscode.window.showInformationMessage('Enriched prompt: ' + enriched);
        }
    }));
    // Quick Fix provider (for diagnostics from this extension)
    class QuickFixProvider {
        provideCodeActions(document, range, context) {
            const actions = [];
            for (const diagnostic of context.diagnostics) {
                if (diagnostic.source !== 'SecureCode') {
                    continue;
                }
                // Only provide a fix for messages that indicate hardcoded secrets
                const msg = diagnostic.message.toLowerCase();
                if (msg.includes('hardcod') || msg.includes('secret')) {
                    const title = 'Replace hardcoded secret with environment variable';
                    const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
                    // Instead of setting action.edit directly, we attach a command so we can re-run semgrep after apply
                    action.command = {
                        title,
                        command: 'secureCode.applyQuickFix',
                        arguments: [document.uri, diagnostic.range, document.languageId]
                    };
                    action.diagnostics = [diagnostic];
                    actions.push(action);
                }
            }
            return actions;
        }
    }
    QuickFixProvider.providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];
    // Register CodeAction provider for all files
    context.subscriptions.push(vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, new QuickFixProvider(), {
        providedCodeActionKinds: QuickFixProvider.providedCodeActionKinds
    }));
    // Command that applies the quick fix and re-runs semgrep for the file
    context.subscriptions.push(vscode.commands.registerCommand('secureCode.applyQuickFix', async (uri, rangeObj, languageId) => {
        try {
            // reconstruct range (rangeObj could be a Range or plain object)
            let range;
            if (rangeObj instanceof vscode.Range) {
                range = rangeObj;
            }
            else {
                const s = rangeObj.start || rangeObj;
                const e = rangeObj.end || rangeObj;
                const start = new vscode.Position(s.line, s.character || s.col || 0);
                const end = new vscode.Position(e.line, e.character || e.col || 0);
                range = new vscode.Range(start, end);
            }
            const doc = await vscode.workspace.openTextDocument(uri);
            const replacement = getReplacementForLanguage(languageId);
            const edit = new vscode.WorkspaceEdit();
            edit.replace(uri, range, replacement);
            const success = await vscode.workspace.applyEdit(edit);
            if (success) {
                // optionally save to trigger onDidSaveTextDocument based scans
                await doc.save();
                // re-run semgrep scan on this file
                const newDoc = await vscode.workspace.openTextDocument(uri);
                runSemgrepForDocument(newDoc);
                vscode.window.showInformationMessage('Quick fix applied and file rescanned.');
            }
            else {
                vscode.window.showErrorMessage('Failed to apply quick fix.');
            }
        }
        catch (e) {
            console.error('applyQuickFix error', e);
            vscode.window.showErrorMessage('Error applying quick fix: ' + String(e));
        }
    }));
    // choose replacement text based on language
    function getReplacementForLanguage(languageId) {
        switch (languageId) {
            case 'javascript':
            case 'javascriptreact':
            case 'typescript':
            case 'typescriptreact':
                return 'process.env.SECRET_KEY';
            case 'python':
                return 'os.environ.get(\"SECRET_KEY\")';
            case 'go':
                return 'os.Getenv(\"SECRET_KEY\")';
            default:
                return '<ENV_SECRET>';
        }
    }
    // on activation optionally scan currently opened text editors (so the panel shows results immediately)
    for (const editor of vscode.window.visibleTextEditors) {
        runSemgrepForDocument(editor.document);
    }
    console.log('Secure Code Assistant activated');
}
exports.activate = activate;
function deactivate() {
    // nothing special for now
}
exports.deactivate = deactivate;
//# sourceMappingURL=extension.js.map