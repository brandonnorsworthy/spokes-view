# README screenshots

How the images in [`../images/`](../images/) are made, so they can be redone after a UI change. The data is invented: `seed.py` builds a demo tree with every state the viewer can draw (open, in progress, waiting, answered, stalled, done, dropped, deferred, repeating, due and overdue, focus, priorities, types, refinements, tracked, ordered steps, notes and source).

Never point `seed.py` at a Spokes server you care about: it writes to it.

```sh
# 1. A throwaway Spokes and Spokes View on a private network.
docker network create spokes-demo-net
docker run -d --name spokes-demo --network spokes-demo-net -p 127.0.0.1:18787:8787 \
  -e SPOKES_TZ=America/Chicago -v spokes-demo-data:/data ghcr.io/brandonnorsworthy/spokes:latest
docker run -d --name spokes-view-demo --network spokes-demo-net -p 127.0.0.1:18788:8788 \
  -e SPOKES_VIEW_SERVERS="Demo=http://spokes-demo:8787" ghcr.io/brandonnorsworthy/spokes-view:latest

# 2. Seed it (about two minutes: it spaces writes out for Replay and waits for two claims to lapse).
python3 seed.py http://127.0.0.1:18787

# 3. Shoot at 2x (needs Playwright: npm i playwright && npx playwright install chromium).
node shoot.mjs http://127.0.0.1:18788 http://127.0.0.1:18787 out

# 4. Compress into ../images/ (ImageMagick).
for f in out/*.png; do magick "$f" -quality 80 -define webp:method=6 "../images/$(basename "$f" .png).webp"; done

# 5. Clean up.
docker rm -f spokes-demo spokes-view-demo && docker volume rm spokes-demo-data && docker network rm spokes-demo-net
```

The images in this repo were taken with Spokes 0.34.0 and Spokes View 0.17.1 (the build with the logo mark) at 1600×1000, dark theme; the two globe pictures with Spokes 0.45.0 and Spokes View 0.26.0. Those two need a graphics card and open a browser window. The Spokes repo carries copies of `tree.webp` and `kanban-status.webp`.
