#!/usr/bin/env python3
"""Plugin page images for Next Agent: writes one HTML page per image and shoots it with headless Chrome."""
import subprocess, sys, pathlib, urllib.parse
HERE = pathlib.Path(__file__).parent
OUT = pathlib.Path(sys.argv[1])
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

def frame(do="", light=False, hide=""):
    q = {k: v for k, v in (("do", do), ("theme", "light" if light else ""), ("hide", hide)) if v}
    return "frame.html" + ("?" + urllib.parse.urlencode(q) if q else "")

CSS = """
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{font-family:-apple-system,'SF Pro Display',system-ui,sans-serif;color:#f4f4f5;
 background:radial-gradient(900px 600px at 12% 0%,#2a1206 0%,#0c0a09 55%,#09090b 100%);overflow:hidden}
body.light{color:#18181b;background:radial-gradient(900px 600px at 12% 0%,#ffe1d2 0%,#faf7f5 55%,#f4f4f5 100%)}
.page{display:flex;gap:40px;height:100%;padding:40px;align-items:center;justify-content:center}
.copy{flex:0 1 400px;min-width:0}
.page.one{gap:120px}.page.one .copy{flex-basis:480px}
.tag{font:600 13px/1 ui-monospace,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:#ff4f00}
h1{font-size:44px;line-height:1.08;letter-spacing:-.02em;margin:18px 0 16px;font-weight:700}
p{font-size:19px;line-height:1.5;margin:0;color:#a1a1aa;max-width:23em}
body.light p{color:#52525b}
.panel{width:360px;height:720px;flex:none;border-radius:14px;overflow:hidden;border:1px solid #2e2a28;
 box-shadow:0 30px 80px rgba(0,0,0,.55);background:#0a0a0a}
body.light .panel{border-color:#e4e4e7;box-shadow:0 30px 80px rgba(120,50,10,.18);background:#fff}
.panel iframe{width:400px;height:800px;border:0;transform:scale(.9);transform-origin:0 0;display:block}
.mark{display:grid;place-items:center;background:linear-gradient(145deg,#ff6a1f,#f03d00);border-radius:22%}
.mark svg{width:58%;height:58%}
"""
MARK = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5l7 7-7 7"/><path d="M13 5l7 7-7 7"/></svg>'

def page(name, body, cls=""):
    (HERE / f"{name}.html").write_text(f'<!doctype html><meta charset="utf-8"><style>{CSS}</style><body class="{cls}">{body}')

def shot(tag, h1, text, frames, light=False):
    panels = "".join(f'<div class="panel"><iframe src="{f}"></iframe></div>' for f in frames)
    return f'<div class="page{" one" if len(frames) == 1 else ""}"><div class="copy"><div class="tag">{tag}</div><h1>{h1}</h1><p>{text}</p></div>{panels}</div>'

OPEN = "click=.na-chev"
SHOTS = [
  ("01-queue", "Next Agent", "Jump to the agent that waits on you",
   "One list of every agent that needs an answer, oldest first. One press or one shortcut takes you to the next one.",
   [frame(), frame("text=.na-fold-head~Working|text=.na-fold-head~Idle|top=.na-head~Needs")], False),
  ("02-answer", "Answer in place", "Approve, deny or reply from the card",
   "Open a card to read what the agent asks. Answer it there, and the agent goes on without a jump.",
   [frame(OPEN), frame("click=.na-chev@1")], False),
  ("03-decisions", "Auto-form", "Routine questions answer themselves",
   "Auto-form takes the recommended option after a wait you set. Decisions shows every answer it gave and every question it left for you, with the reason.",
   [frame("click=.na-chev@1"), frame("text=.na-tab~Decisions")], False),
  ("04-hosts", "Every pane", "Working, idle and paired hosts in one place",
   "See which agents work, which are idle and which are snoozed, on this computer and on each paired Orca server.",
   [frame("text=.na-fold-head~Working|text=.na-fold-head~Idle|text=.na-fold-head~Snoozed|top=.na-head~Needs")], False),
  ("05-stats", "Stats", "Know how long agents wait for you",
   "Today's waits, the average and the longest, and the last 7 days by session type.",
   [frame("text=.na-fold-head~More|text=.na-fold-head~Last 7|bottom", hide="enter,arrows,ticker,target")], False),
  ("06-settings", "Settings and themes", "Make the panel yours",
   "Search every setting, choose what the panel shows and set your own colors for light and dark.",
   [frame("click=.na-gear|text=.na-fold-head~Theme", True), frame(OPEN, True)], True),
]

def chrome(name, out, w, h, scale=1, extra=()):
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files",
        f"--window-size={w},{h}", f"--force-device-scale-factor={scale}", "--virtual-time-budget=8000", *extra,
        f"--screenshot={out}", f"file://{HERE}/{name}.html"], check=True, capture_output=True)

only = sys.argv[2:] 
for name, tag, h1, text, frames, light in SHOTS:
    if only and name not in only: continue
    page(name, shot(tag, h1, text, frames, light), "light" if light else "")
    chrome(name, OUT / f"screenshot-{name}.png", 1280, 800, 2)

if not only or "cover" in only:
    cover = f'''<div class="page" style="padding:70px 80px;gap:56px;justify-content:flex-start"><div class="copy" style="flex:1 1 auto">
    <div class="mark" style="width:104px;height:104px">{MARK}</div>
    <h1 style="font-size:84px;margin:36px 0 22px">Next Agent</h1>
    <p style="font-size:30px;max-width:16em;color:#d4d4d8">Jump to the agent that waits on you.</p></div>
    <div class="panel" style="width:400px;height:800px"><iframe style="transform:none" src="{frame()}"></iframe></div>
    <div class="panel" style="width:400px;height:800px;margin-right:-160px"><iframe style="transform:none" src="{frame(OPEN)}"></iframe></div></div>'''
    page("cover", cover); chrome("cover", OUT / "cover.png", 1600, 1000)
if not only or "icon" in only:
    page("icon", f'<style>body{{background:transparent}}</style><div class="mark" style="width:1024px;height:1024px">{MARK}</div>')
    chrome("icon", OUT / "icon.png", 1024, 1024, 1, ["--default-background-color=00000000"])
    subprocess.run(["sips", "-z", "256", "256", str(OUT / "icon.png")], check=True, capture_output=True)
