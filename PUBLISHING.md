# Publishing create-copilot-sdk-app

This guide is just for you, the maintainer. It isn't part of the npm package.

## 1. Test it on your machine first

```bash
cd create-copilot-sdk-app
npm pack           # creates create-copilot-sdk-app-1.0.1.tgz
cd ..
npx --yes --package "$PWD/create-copilot-sdk-app/create-copilot-sdk-app-1.0.1.tgz" create-copilot-sdk-app test-poc
```

Use the full path (`$PWD/...`): if your home folder has its own `node_modules`, npm resolves `./` from there instead.

That should create `test-poc`, install it, sign you in to Copilot and open the chat. Ask it something to confirm it answers end to end. Then delete `test-poc` and the `.tgz`.

## 2. Publish to npm (public)

The code lives at https://github.com/1995maheshsd-arch/create-copilot-sdk-app (private for now). Make the repo public before you publish, so the npm page can link to it: repo **Settings → General → Danger Zone → Change visibility**.


1. Create an account at https://www.npmjs.com/signup.
2. Turn on **two-factor authentication** in your npm account settings. npm requires it to publish.
3. In the package folder:

```bash
npm login          # opens the browser to sign in
npm publish        # asks for your 2FA code
```

4. Check that it works for everyone:

```bash
npm create copilot-sdk-app@latest my-poc
```

The name `create-copilot-sdk-app` was free on 3 Dec 2026. If someone takes it first, change `name` and the `bin` key in `package.json` to the runner-up, `create-copilot-poc`. People would then run `npm create copilot-poc@latest`.

**Keep it clearly unofficial.** Don't add "github" or "official" to the name, and keep the "Not affiliated with GitHub or Microsoft" line in the README. That way it can't be mistaken for GitHub's own tool.

## 3. Release updates

```bash
npm version patch   # 1.0.1 → 1.0.2  (use "minor" for new features)
npm publish
```

## 4. Keep the Copilot SDK up to date

GitHub/Microsoft update `@microsoft/copilot-sdk` often. To refresh the template:

```bash
cd template
mv _package-lock.json package-lock.json
npm install @microsoft/copilot-sdk@latest vite@latest @vitejs/plugin-react@latest
npm run build                  # quick check that the UI still builds
npm run check                  # quick check that the SDK starts
rm -rf node_modules dist
mv package-lock.json _package-lock.json
```

Then test (step 1), bump the version and publish.

**Why the underscores?** npm drops `.gitignore` and lockfiles from published packages. The template stores them as `_gitignore`, `_env.example` and `_package-lock.json`, and `index.mjs` renames them when it creates a project.

## Changing the VS Code bridge

After you edit anything in `template/vscode-bridge/`:

1. Bump `version` in `template/vscode-bridge/package.json`. The launcher reinstalls the extension when the version changes.
2. Rebuild the extension package: `npm run build:bridge`.
3. Commit the new `copilot-poc-bridge.vsix` together with your code changes.

## Company-only alternative

If you'd rather not publish publicly, use a scope and your company's registry, for example GitHub Packages:

1. In `package.json`, set `"name": "@your-org/create-copilot-sdk-app"` and add:

```json
"publishConfig": { "registry": "https://npm.pkg.github.com" }
```

2. Publish with `npm publish`, signed in to that registry.
3. Developers add this line to their `~/.npmrc` once:

```
@your-org:registry=https://npm.pkg.github.com
```

4. They then run:

```bash
npm create @your-org/copilot-sdk-app@latest my-poc
```
