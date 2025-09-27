# Secure Code Assistant (minimal demo)

## Prerequisites
- Node.js + npm
- VS Code
- Python + pip (for semgrep)
  - Install semgrep: `pip install semgrep`

## Setup
1. Clone/copy this repo.
2. `npm install`
3. `npm run compile`
4. Open this folder in VS Code.
5. Press `F5` to run an Extension Development Host (new VS Code window).
6. In the new window open `samples/sample.js` or `samples/sample.py`.
7. Save the file -> extension runs semgrep on save and shows diagnostics.
8. Click the lightbulb or hover over the diagnostic to apply Quick Fix (replace with env var).
9. Use `Ctrl/Cmd+Shift+P` -> `SecureCode: Enhance Prompt` to demo the prompt enrichment.
