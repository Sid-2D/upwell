# Upwell

A one-thumb slingshot climber for vertical screens. Fling yourself up a glowing shaft from web to web and stay ahead of the Murk rising from below.

**Play it:** [upwell.sidplay.dev](https://upwell.sidplay.dev)

## How to play

- **Drag back and let go** to fling. The dotted arc shows where you'll go.
- **Land in a web** and you stick to it automatically.
- **Bounce off the walls** to build your multiplier and carry momentum into the next fling.
- **Touch and hold while flying** to pass through webs and keep the combo going.
- **Don't let the Murk catch you.** Touching its edge slows you down, and sinking into it ends the run.

New elements appear as you climb: rubber walls (50 m), dry webs that burn away (100 m), ice walls (150 m), swinging webs (200 m), moss walls (250 m), sliding webs (300 m), side winds (350 m) and updrafts (420 m).

Your best height and score are saved in your browser.

## Play with friends

Tap **Play with friends** on the start screen or after a run.

- **Race** (2 to 4 phones): everyone climbs the same shaft at the same time and sees the others as glowing ghosts. One player creates a room and shares the 4-letter code or invite link. *Sprint* ends at a gold finish line at 250 m. In *Survival* the Murk keeps speeding up until one climber is left.
- **Tether on one phone**: two climbers tied by a strand of silk, one thumb each (left half and right half of the screen). Take turns: one holds a web while the other flings. Catching webs in turn builds the team multiplier. Hanging at the end of a taut strand below your partner, you can fling again, and landing above them is a *whip*. Hold the screen while your partner flings to brace, or a hard yank can tear a dry web loose.
- **Tether online**: the same game on two phones. The room's first player runs the climb and the second phone sends its flings over the room.

## Built with

Plain HTML5 canvas and JavaScript in a single `index.html`. No framework, no build step and no dependencies apart from the Fredoka font from Google Fonts.

The online modes use a small room server in `server/`: a Cloudflare Worker with one Durable Object per room code, which relays small JSON messages between phones. It keeps nothing once a room is empty.

## Run it locally

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 8000
```

Then visit http://localhost:8000.

## Deploying

The site is static, so any static host works. The live version runs on Cloudflare Pages, which automatically deploys every push to `main`.

The room server deploys with Wrangler from the `server/` folder (`npx wrangler deploy`) and runs on the Workers Free plan at `rooms.sidplay.dev`. To try it locally, run `npx wrangler dev` in `server/` and change `ROOMS` near the end of `index.html` to `http://127.0.0.1:8787`.
