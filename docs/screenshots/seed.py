#!/usr/bin/env python3
"""Seed a throwaway Spokes server with made-up demo data for the README screenshots.

Every name here is invented. The tree has the usual shape (areas, projects, epics,
steps) and puts at least one node in every state Spokes and Spokes View can show:
open, in progress, waiting, answered, stalled, done, dropped, deferred, repeating,
due, overdue, focus, priorities 1-4, every type and refinement, tracked, ordered steps,
notes and source.

Usage (stdlib only; never point it at a tree you care about):

    python3 docs/screenshots/seed.py http://127.0.0.1:18787

It waits about 70 seconds at the end so a one-minute claim can lapse into "stalled".
"""

import datetime as dt
import json
import sys
import time
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:18787").rstrip("/")
_rpc_id = 0


def call(tool, **args):
    """Calls one MCP tool over Streamable HTTP and returns its text reply."""
    global _rpc_id
    _rpc_id += 1
    body = json.dumps(
        {"jsonrpc": "2.0", "id": _rpc_id, "method": "tools/call",
         "params": {"name": tool, "arguments": args}}
    ).encode()
    req = urllib.request.Request(
        BASE + "/mcp", data=body, method="POST",
        headers={"Content-Type": "application/json",
                 "Accept": "application/json, text/event-stream"},
    )
    with urllib.request.urlopen(req) as resp:
        reply = json.load(resp)
    if "error" in reply:
        raise SystemExit(f"{tool} failed: {reply['error']}")
    text = reply["result"]["content"][0]["text"]
    if reply["result"].get("isError"):
        raise SystemExit(f"{tool} refused: {text}")
    return text


def day(offset):
    return (dt.date.today() + dt.timedelta(days=offset)).isoformat()


def T(title, *children, **fields):
    """A node spec: title, children, and any add field (type, refinement, ...)."""
    node = {"title": title, **fields}
    if children:
        node["children"] = list(children)
    return node


def A(title, *children, **fields):
    return T(title, *children, kind="area", **fields)


# ---------------------------------------------------------------- the tree

LUMEN = A(
    "Lumen (self-hosted photo library)",
    T("Epic: Albums and sharing",
      T("Album data model", type="feature", refinement="ready"),
      T("Share links that expire", type="feature", refinement="ready",
        notes="Signed URLs, default 7 days, revocable from the album page."),
      T("Public album page", type="feature", refinement="planned"),
      T("Password-protected albums", type="feature", refinement="brainstormed"),
      T("Album cover picker", type="feature", refinement="ready"),
      T("Share to a group of people", type="feature", refinement="idea"),
      T("Old share links still work after revoke", type="bug", refinement="understood", priority=1),
      type="epic", refinement="planned", priority=1, tracked=True,
      aliases=["albums", "sharing", "share links"]),
    T("Epic: Import pipeline",
      T("Watch-folder importer", type="feature", refinement="ready"),
      T("HEIC photos import rotated", type="bug", refinement="understood"),
      T("Detect duplicate photos", type="spike", refinement="understood",
        notes="Compare perceptual hashes (pHash vs dHash) on a 10k-photo sample."),
      T("Bulk import progress bar", type="feature", refinement="planned"),
      T("Import from a cloud export archive", type="feature", refinement="idea"),
      T("Keep original file names", type="chore", refinement="ready"),
      type="epic", refinement="understood", priority=2, tracked=True,
      aliases=["import", "ingest", "uploads"]),
    T("Epic: Mobile app",
      T("Pick a cross-platform framework", type="spike", refinement="understood"),
      T("Offline gallery cache", type="feature", refinement="idea"),
      T("Background upload on Wi-Fi", type="feature", refinement="brainstormed"),
      T("Push notification when an album is shared", type="feature", refinement="idea"),
      type="epic", refinement="brainstormed", priority=3,
      aliases=["phone app", "ios android"]),
    T("Epic: Search by people and places",
      T("Face clustering prototype", type="spike", refinement="understood"),
      T("Map of geotagged photos", type="feature", refinement="planned"),
      T("Search box with filters", type="feature", refinement="brainstormed"),
      type="epic", refinement="idea", priority=3, tracked=True,
      aliases=["people search", "places", "faces"]),
    T("Release 1.0",
      T("Freeze features"),
      T("Write release notes"),
      T("Tag and publish the image"),
      T("Announce on the project page"),
      ordered=True, type="chore", refinement="planned", aliases=["1.0 release", "launch"]),
    T("Thumbnails are blank in Safari", type="bug", refinement="ready", priority=1),
    T("Upgrade the database driver", type="chore", refinement="ready"),
    T("Dark mode for the web UI", type="feature", refinement="understood"),
    T("Try a vector index for similar photos", type="idea", refinement="idea"),
    aliases=["photo app", "lumen", "photo library"],
    notes="A self-hosted photo library: albums, sharing, import, search.",
)

TREE = [
    A("Development",
      A("Projects",
        LUMEN,
        A("Trailhead (hiking trip planner)",
          T("Trail difficulty scores", type="feature", refinement="planned"),
          T("Offline maps export", type="feature", refinement="brainstormed"),
          T("Weather check before a trip", type="feature", refinement="ready"),
          T("Elevation chart is cut off on small screens", type="bug", refinement="understood"),
          T("Share a trip with friends", type="feature", refinement="idea"),
          T("Packing list templates", type="feature", refinement="understood"),
          T("Epic: GPX route import",
            T("Parse GPX files", type="feature"),
            T("Show the route on the map", type="feature"),
            type="epic", tracked=True, aliases=["gpx", "route import"]),
          aliases=["hiking app", "trip planner"]),
        T("Personal website refresh",
          T("Pick a static site generator", type="spike"),
          T("Port the old posts"),
          T("New landing page"),
          T("Point the domain at it"),
          ordered=True, type="feature", refinement="planned", priority=2, tracked=True,
          aliases=["blog", "homepage"]),
        aliases=["projects", "apps"]),
      A("Mod ideas",
        T("Bigger backpacks mod", type="idea", refinement="idea"),
        T("Weather that affects crops", type="idea", refinement="brainstormed"),
        aliases=["game mods"]),
      T("Clean up old git branches", type="chore", refinement="ready", priority=4),
      aliases=["dev", "coding"]),
    A("Homelab",
      T("Offsite backups",
        T("Choose a backup target", type="spike", refinement="understood"),
        T("Encrypt backups before upload", type="feature", refinement="planned"),
        T("Test a full restore", type="chore", refinement="planned"),
        ordered=True, type="epic", refinement="planned", priority=2, tracked=True,
        aliases=["backups", "offsite"]),
      T("Renew TLS certificates", type="chore", recur="every 3 months"),
      T("Replace the NAS fan", type="chore", refinement="ready"),
      T("Monitoring dashboard", type="feature", refinement="ready",
        aliases=["grafana", "metrics"]),
      T("Move DNS to config as code", type="chore", refinement="understood"),
      T("Put every service behind the reverse proxy", type="chore", refinement="planned"),
      T("Set up a VPN for remote access", type="feature", refinement="brainstormed"),
      T("UPS shuts the server down cleanly", type="bug", refinement="understood", priority=2),
      T("Tidy the network rack", type="chore", refinement="ready", priority=4),
      aliases=["server", "home server"]),
    A("Gaming",
      T("Host a co-op survival server for friends", type="feature", refinement="understood"),
      T("Back up game saves nightly", type="chore", refinement="ready", recur="daily"),
      T("Try the new racing game with the group", type="idea", refinement="idea"),
      T("Controller drifts left", type="bug", refinement="understood"),
      T("Finish the RPG backlog",
        T("Finish the dragon questline"),
        T("Try the new expansion"),
        aliases=["backlog games"]),
      aliases=["games"]),
    A("Hobbies",
      A("Woodworking",
        T("Build a walnut bookshelf",
          T("Draw the plans"),
          T("Buy lumber"),
          T("Cut and join"),
          T("Sand and oil"),
          ordered=True, aliases=["bookshelf", "shelf"]),
        T("Sharpen the chisels", recur="monthly"),
        T("Cutting board gifts", type="idea", refinement="brainstormed"),
        T("Dust collection for the table saw", type="chore", refinement="planned"),
        aliases=["wood shop"]),
      A("Photography",
        T("Print the best shots of the year", type="idea", refinement="brainstormed"),
        T("Learn night-sky photography", type="spike", refinement="idea"),
        T("Clean the camera sensor", type="chore", refinement="ready"),
        T("Sort last summer's trip photos", type="chore", refinement="understood"),
        aliases=["camera"]),
      aliases=["hobby"]),
    A("Health & Fitness",
      T("Morning stretch routine", recur="daily"),
      T("Book the annual checkup", type="chore"),
      T("Run a 10k", type="idea", refinement="brainstormed"),
      T("Meal-prep plan for weekdays", type="chore", refinement="planned"),
      T("Fix the squeaky exercise bike", type="bug", refinement="ready"),
      aliases=["health", "fitness", "exercise"]),
    A("Learning",
      T("Spanish lesson", recur="every 2 days"),
      T("Read a book on compilers", type="spike", refinement="understood"),
      T("Learn basic electronics", type="idea", refinement="idea"),
      T("Finish the statistics course",
        T("Probability basics"),
        T("Distributions"),
        T("Hypothesis testing"),
        ordered=True, type="chore", refinement="planned"),
      T("Practice typing speed", type="chore", recur="weekly"),
      aliases=["study", "courses"]),
]


def ids_by_title():
    with urllib.request.urlopen(BASE + "/api/tree?depth=10&include_closed=true") as r:
        tree = json.load(r)
    return {n["title"]: f"SPOKE-{n['id']}" for n in tree["nodes"]}


def main():
    # Spaced out so Replay in Spokes View has steps to play (a step is one instant + agent).
    for top in TREE:
        call("add", agent="seed", **top)
        time.sleep(1.1)
    ID = ids_by_title()

    def i(title):
        return ID[title]

    # Notes, source (the user's raw words) and dates.
    call("update", id=i("Lumen (self-hosted photo library)"), agent="seed",
         notes_append="Goal for 1.0: import, albums and share links working end to end.")
    call("add", parent=i("Epic: Albums and sharing"), agent="seed",
         title="Download a whole album as a zip", type="feature", refinement="understood",
         source="can people grab the whole album at once?? like one zip, my mom keeps asking",
         aliases=["zip download", "album download"])
    call("update", id=i("Offsite backups"), agent="seed",
         notes="Plan: nightly encrypted snapshots to a second site, kept 30 days.\n"
               "Target picked: a friend's NAS over a VPN (cheaper than cloud storage).",
         source_append="i really need offsite backups before the nas dies lol")
    call("update", id=i("Thumbnails are blank in Safari"), due=day(-4), agent="seed")
    call("update", id=i("Release 1.0"), due=day(5), agent="seed")
    call("update", id=i("Book the annual checkup"), due=day(2), agent="seed")
    call("update", id=i("Renew TLS certificates"), due=day(12), agent="seed")
    call("update", id=i("Replace the NAS fan"), defer_until=day(10), agent="seed")
    call("update", id=i("Background upload on Wi-Fi"), defer_until=day(20), agent="seed")
    call("update", id=i("Run a 10k"), priority=4, agent="seed")

    # Focus list.
    for t in ["Thumbnails are blank in Safari", "Epic: Albums and sharing", "Release 1.0"]:
        call("focus", id=i(t), agent="seed")
    time.sleep(1.1)

    # Finished work.
    call("set_status", status="done", agent="seed", ids=[i(t) for t in [
        "Album data model", "Watch-folder importer", "Keep original file names",
        "Upgrade the database driver", "Freeze features", "Pick a static site generator",
        "Draw the plans", "Buy lumber", "Finish the dragon questline",
        "Weather check before a trip", "Choose a backup target", "Album cover picker",
        "Probability basics", "Clean the camera sensor", "Tidy the network rack",
        "Parse GPX files", "Show the route on the map", "Epic: GPX route import",
    ]])
    time.sleep(1.1)
    call("set_status", status="dropped", agent="seed", ids=[i(t) for t in [
        "Import from a cloud export archive", "Bigger backpacks mod", "Share to a group of people",
    ]])
    time.sleep(1.1)

    # Agents at work: claims (live), questions, answers.
    call("claim", id=i("Share links that expire"), agent="sonnet-blue", lease_minutes=600)
    time.sleep(1.1)
    call("claim", id=i("Detect duplicate photos"), agent="opus-red", lease_minutes=600)
    time.sleep(1.1)
    call("claim", id=i("Monitoring dashboard"), agent="sonnet-green", lease_minutes=600)
    time.sleep(1.1)
    call("claim", id=i("Write release notes"), agent="opus-red", lease_minutes=600)
    time.sleep(1.1)
    call("claim", id=i("Cut and join"), agent="local-qwen", lease_minutes=600)
    time.sleep(1.1)
    call("ask", id=i("HEIC photos import rotated"), agent="sonnet-blue",
         question="Fix rotation on import, or keep the original and rotate on display?")
    time.sleep(1.1)
    call("ask", id=i("Point the domain at it"), agent="opus-red",
         question="Which registrar holds the domain?")
    time.sleep(1.1)
    call("ask", id=i("Pick a cross-platform framework"), agent="sonnet-green",
         question="Is a web app wrapped in a native shell good enough for v1?")
    time.sleep(1.1)
    call("answer", id=i("Pick a cross-platform framework"),
         text="Yes, start with the wrapped web app; go native later if it feels slow.")
    time.sleep(1.1)

    # Stalled: a claim whose lease runs out.
    call("claim", id=i("Face clustering prototype"), agent="sonnet-gray", lease_minutes=1)
    time.sleep(1.1)
    call("claim", id=i("Encrypt backups before upload"), agent="local-qwen", lease_minutes=1)
    time.sleep(1.1)
    print("Seeded. Waiting 70 s for two claims to lapse into 'stalled'...")
    time.sleep(70)
    print(call("next", limit=8))


if __name__ == "__main__":
    main()
