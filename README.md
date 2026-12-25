# Upwell

A one-thumb slingshot climber for vertical screens. Fling yourself up a glowing shaft from crystal to crystal and stay ahead of the Murk rising from below.

**Play it:** [upwell.sidplay.dev](https://upwell.sidplay.dev)

## How to play

- **Drag back and let go** to fling. The dotted arc shows where you'll go.
- **Catch a crystal anchor** and you stick to it automatically.
- **Bounce off the walls** to build your multiplier and carry momentum into the next fling.
- **Touch and hold while flying** to pass through anchors and keep the combo going.
- **Don't let the Murk catch you.** Touching its edge slows you down, and sinking into it ends the run.

New elements appear as you climb: rubber walls (50 m), cracked anchors (100 m), ice walls (150 m), swinging anchors (200 m), moss walls (250 m), sliding anchors (300 m), side winds (350 m) and updrafts (420 m).

Your best height and score are saved in your browser.

## Built with

Plain HTML5 canvas and JavaScript in a single `index.html`. No framework, no build step and no dependencies apart from the Fredoka font from Google Fonts.

## Run it locally

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 8000
```

Then visit http://localhost:8000.

## Deploying

The site is static, so any static host works. The live version runs on Cloudflare Pages, which deploys every push to `main` automatically.
