# Canvas Flow Dots

Animated colored dots that flow along connections in Obsidian Canvas. Use them to show direction, data flow or which links matter most.

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **Canvas Flow Dots**, then install and enable it.

## Use

1. Select one or more connections in a Canvas.
2. Click the dot button in the selection toolbar.
3. Pick one of the theme colors or a custom color. Pick **Off** to remove the dots.

Colors are saved in the `.canvas` file, so the dots come back when you reopen the canvas.

To pause or resume animation in a canvas, use the play/pause button in the Canvas controls, or run the **Toggle flow dots in current canvas** command.

## Development

```sh
npm ci
npm run dev   # rebuild main.js on change
npm run build # type-check and build for production
npm run lint
```

To test locally, copy `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/canvas-flow-dots/` in your vault.

## Releasing

```sh
npm version patch   # or minor / major; updates manifest.json and versions.json
git push --follow-tags
```

Pushing the tag runs the release workflow, which builds the plugin and attaches `main.js`, `manifest.json` and `styles.css` to a GitHub release.

## License

[MIT](LICENSE)
