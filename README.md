# Canvas Flow Dots

Animated colored dots that flow along connections in Obsidian Canvas.

![Flow dots in a canvas](docs/demo.gif)

## Features

- Dots move along selected connections in the direction of the arrow.
- Pick a color from the selection toolbar: six theme colors or a custom one.
- Colors are saved in the `.canvas` file.
- Pause or resume per canvas from the Canvas controls or a command.
- On large canvases, off-screen edges are skipped and animation sleeps when there is nothing to draw.

## Installation

### From Community plugins

1. Open **Settings → Community plugins** and turn off **Restricted mode** if it is on.
2. Select **Browse** and search for **Canvas Flow Dots**.
3. Select **Install**, then **Enable**.

### Manually

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/costynus/canvas-flow-dots/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/canvas-flow-dots/`.
3. Restart Obsidian, or reload plugins, then enable **Canvas Flow Dots** in **Settings → Community plugins**.

## Usage

1. Open a canvas and select one or more connections. Shift-click to select several.
2. In the selection toolbar, select the **Flow dot** button.
3. Pick one of the six theme colors, or the rainbow swatch for a custom color. A dot starts moving along each selected connection.
4. To remove the dots, select the connections again and pick **Off** (the crossed-out circle).

The dot follows the arrow. A connection with an arrow only at its start runs from the end to the start; one with no arrows or with arrows on both ends runs from start to end.

To pause or resume all dots in a canvas, use the pause button in the Canvas controls on the right, or run **Canvas Flow Dots: Toggle flow dots in current canvas** from the command palette.

If **Reduce motion** is turned on in your system settings, dots stay still in the middle of their connection.

![Color picker](docs/color-picker.png)

![Flow dots](docs/flow-dots.png)
