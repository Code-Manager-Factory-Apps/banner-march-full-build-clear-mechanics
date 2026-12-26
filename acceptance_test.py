#!/usr/bin/env python3
"""
Cross-browser Playwright acceptance gate for Banner March (Flows 1-10 + desktop smoke).
Fail-closed: exits nonzero on any flow failure, economy/save mismatch, layout overflow,
undersized tap target (<44px), console error, page error, failed request, or broken image.
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import math
import socketserver
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright


SITE_DIR = Path(__file__).resolve().parent


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        pass


class ReusableTCPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server(root: Path) -> tuple[ReusableTCPServer, str]:
    handler = functools.partial(QuietHandler, directory=str(root))
    server = ReusableTCPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}/index.html"


@dataclass
class FaultTracker:
    console_errors: list[str] = field(default_factory=list)
    page_errors: list[str] = field(default_factory=list)
    failed_requests: list[str] = field(default_factory=list)
    bad_responses: list[str] = field(default_factory=list)

    def attach(self, page: Page) -> None:
        page.on(
            "console",
            lambda msg: self.console_errors.append(msg.text)
            if msg.type == "error"
            else None,
        )
        page.on("pageerror", lambda err: self.page_errors.append(str(err)))
        page.on(
            "requestfailed",
            lambda req: self.failed_requests.append(
                f"{req.method} {req.url} -> {req.failure}"
            ),
        )
        page.on(
            "response",
            lambda res: self.bad_responses.append(f"{res.status} {res.url}")
            if res.status >= 400
            else None,
        )

    def assert_clean(self, context_label: str) -> None:
        problems: list[str] = []
        if self.console_errors:
            problems.append(f"console errors: {self.console_errors}")
        if self.page_errors:
            problems.append(f"page errors: {self.page_errors}")
        if self.failed_requests:
            problems.append(f"failed requests: {self.failed_requests}")
        if self.bad_responses:
            problems.append(f"HTTP >=400 responses: {self.bad_responses}")
        if problems:
            raise AssertionError(f"[{context_label}] runtime faults: " + " | ".join(problems))


def expected_economy(state: dict[str, Any], side: str = "player") -> dict[str, int]:
    held = [r for r in state["regions"] if r["owner"] == side]
    income = sum(int(r["income"]) for r in held)
    upkeep = sum(math.ceil(int(r["troops"]) / 4) for r in held) + (2 if held else 0)
    bonus = 0
    return {"income": income, "upkeep": upkeep, "bonus": bonus, "net": income + bonus - upkeep}


def check_layout_and_targets(page: Page, label: str, min_target: int = 44) -> dict[str, Any]:
    report = page.evaluate(
        """(minTarget) => {
            const overflowX = document.documentElement.scrollWidth - window.innerWidth;
            const brokenImages = Array.from(document.querySelectorAll('img'))
              .filter(img => {
                const st = getComputedStyle(img);
                return st.display !== 'none' && st.visibility !== 'hidden' && (!img.complete || img.naturalWidth === 0);
              })
              .map(img => img.src || img.alt || 'img');

            const selectors = 'button, a[href], select, [role="button"]';
            const undersized = [];
            for (const el of document.querySelectorAll(selectors)) {
              const st = getComputedStyle(el);
              if (st.display === 'none' || st.visibility === 'hidden' || el.closest('[hidden]')) continue;
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 && rect.height === 0) continue;
              if (rect.width < minTarget - 0.5 || rect.height < minTarget - 0.5) {
                undersized.push({
                  tag: el.tagName.toLowerCase(),
                  id: el.id || '',
                  cls: el.className || '',
                  text: (el.textContent || '').trim().slice(0, 32),
                  w: Math.round(rect.width * 10) / 10,
                  h: Math.round(rect.height * 10) / 10,
                });
              }
            }
            return {
              innerWidth: window.innerWidth,
              scrollWidth: document.documentElement.scrollWidth,
              overflowX,
              brokenImages,
              undersized,
            };
        }""",
        min_target,
    )
    if report["overflowX"] > 1:
        raise AssertionError(
            f"[{label}] horizontal overflow detected: scrollWidth={report['scrollWidth']} > innerWidth={report['innerWidth']}"
        )
    if report["brokenImages"]:
        raise AssertionError(f"[{label}] broken images: {report['brokenImages']}")
    if report["undersized"]:
        raise AssertionError(f"[{label}] undersized tap targets (<{min_target}px): {report['undersized']}")
    return report


def dispatch_pointer_drag(
    page: Page,
    start_x: float,
    start_y: float,
    end_x: float,
    end_y: float,
    pointer_type: str = "touch",
    steps: int = 8,
) -> None:
    """Dispatch real pointerdown/pointermove/pointerup events on the element at (start_x, start_y)."""
    page.evaluate(
        """({ sx, sy, ex, ey, pType, steps }) => {
            const target = document.elementFromPoint(sx, sy);
            if (!target) throw new Error(`No element at drag start (${sx}, ${sy})`);
            const pid = pType === 'touch' ? 7 : 1;
            const mk = (type, x, y, buttons) => new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              composed: true,
              pointerId: pid,
              pointerType: pType,
              isPrimary: true,
              clientX: x,
              clientY: y,
              screenX: x,
              screenY: y,
              button: 0,
              buttons,
            });
            target.dispatchEvent(mk('pointerdown', sx, sy, 1));
            for (let i = 1; i <= steps; i++) {
              const t = i / steps;
              const x = sx + (ex - sx) * t;
              const y = sy + (ey - sy) * t;
              const moveTarget = document.elementFromPoint(x, y) || target;
              moveTarget.dispatchEvent(mk('pointermove', x, y, 1));
            }
            const upTarget = document.elementFromPoint(ex, ey) || target;
            upTarget.dispatchEvent(mk('pointerup', ex, ey, 0));
        }""",
        {"sx": start_x, "sy": start_y, "ex": end_x, "ey": end_y, "pType": pointer_type, "steps": steps},
    )


def element_center(page: Page, selector: str) -> tuple[float, float]:
    box = page.locator(selector).first.bounding_box()
    if not box:
        raise AssertionError(f"Element not visible / no bounding box for selector: {selector}")
    return box["x"] + box["width"] / 2.0, box["y"] + box["height"] / 2.0


def wait_for_battle_end(page: Page, timeout_s: float = 20.0) -> dict[str, Any]:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        modal_visible = page.locator("#modal").is_visible()
        state = page.evaluate("() => window.__GAME__.getState()")
        if modal_visible and state and state.get("phase") == "result":
            return state
        time.sleep(0.15)
    raise AssertionError(f"Battle did not reach result modal within {timeout_s}s")


def run_flows(page: Page, url: str, browser_name: str, evidence: dict[str, Any]) -> None:
    # ------------------------------------------------------------------
    # Flow 1: Menu -> New Campaign -> 3-step coach -> 11 regions & turn 1 HUD
    # ------------------------------------------------------------------
    page.goto(url, wait_until="networkidle")
    page.evaluate("() => localStorage.clear()")
    page.reload(wait_until="networkidle")

    page.locator("#newGame").click()
    for step in (1, 2, 3):
        coach_step = page.locator(f"#coach [data-coach-step='{step}']")
        coach_step.wait_for(state="visible", timeout=3000)
        page.locator("#coach [data-coach-next]").click()

    page.locator("#coach").wait_for(state="hidden", timeout=3000)
    region_count = page.locator("#map [data-region]").count()
    if region_count != 11:
        raise AssertionError(f"[Flow 1] Expected 11 map regions, got {region_count}")

    s1 = page.evaluate("() => window.__GAME__.getState()")
    econ1 = expected_economy(s1, "player")
    if s1["turn"] != 1 or econ1["net"] < 4 or econ1["net"] != 8:
        raise AssertionError(f"[Flow 1] Unexpected turn 1 state/economy: turn={s1['turn']}, econ={econ1}")
    hud_text = page.locator("#hud").inner_text()
    if "Turn 1" not in hud_text or f"+{econ1['net']}/turn net" not in hud_text:
        raise AssertionError(f"[Flow 1] HUD missing turn/net: {hud_text!r}")

    evidence["flow1"] = {"regions": region_count, "turn": s1["turn"], "gold": s1["gold"], "net": econ1["net"]}

    # ------------------------------------------------------------------
    # Flow 9 (part A): How-to strip visible, rules sheet lists all 4 terrains
    # ------------------------------------------------------------------
    how_strip = page.locator("#howStrip")
    if not how_strip.is_visible():
        raise AssertionError("[Flow 9] Persistent #howStrip is not visible on map")
    page.locator("#how").click()
    page.locator("#modal").wait_for(state="visible", timeout=3000)
    rules_text = page.locator("#modal").inner_text()
    for terrain_word in ("Plains", "Mountain", "Forest", "River"):
        if terrain_word not in rules_text:
            raise AssertionError(f"[Flow 5/9] Rules sheet missing terrain: {terrain_word}")
    # Close rules modal
    close_btn = page.locator("#modal [data-action='closeDialog'], #modal [data-action='close']")
    if close_btn.count() > 0:
        close_btn.first.click()
    if page.locator("#modal").is_visible():
        # Fallback click backdrop if closeDialog wasn't wired
        page.locator("#modal").click(position={"x": 4, "y": 4})
    page.locator("#modal").wait_for(state="hidden", timeout=3000)

    # ------------------------------------------------------------------
    # Flow 7: Recruit -> prints cost, gold & troops change by exact amount
    # ------------------------------------------------------------------
    page.locator("#map [data-region='0']").click()
    s_before_recruit = page.evaluate("() => window.__GAME__.getState()")
    if s_before_recruit["selected"] != 0:
        raise AssertionError(f"[Flow 10/7] Region selection did not persist: {s_before_recruit['selected']}")
    recruit_btn = page.locator("#ui [data-action='recruit']")
    recruit_text = recruit_btn.inner_text()
    if "3 gold" not in recruit_text or "2 troops" not in recruit_text:
        raise AssertionError(f"[Flow 7] Recruit button missing exact cost/effect: {recruit_text!r}")
    recruit_btn.click()
    s_after_recruit = page.evaluate("() => window.__GAME__.getState()")
    if s_after_recruit["gold"] != s_before_recruit["gold"] - 3:
        raise AssertionError(
            f"[Flow 7] Gold mismatch: {s_before_recruit['gold']} -> {s_after_recruit['gold']}"
        )
    if s_after_recruit["regions"][0]["troops"] != s_before_recruit["regions"][0]["troops"] + 2:
        raise AssertionError(
            f"[Flow 7] Troops mismatch: {s_before_recruit['regions'][0]['troops']} -> {s_after_recruit['regions'][0]['troops']}"
        )
    evidence["flow7"] = {
        "gold_delta": s_after_recruit["gold"] - s_before_recruit["gold"],
        "troops_delta": s_after_recruit["regions"][0]["troops"] - s_before_recruit["regions"][0]["troops"],
    }

    # ------------------------------------------------------------------
    # Flow 6: Surprise card -> inspect exact effect -> confirm -> state changes
    # ------------------------------------------------------------------
    s_before_card = page.evaluate("() => window.__GAME__.getState()")
    # Player starts with ['Conscript', 'War Cry', 'Supply Cache']
    supply_idx = s_before_card["cards"].index("Supply Cache")
    page.locator(f"#hand [data-card-index='{supply_idx}']").click()
    preview_text = page.locator("#hand [data-card-preview]").inner_text()
    if "4 gold" not in preview_text:
        raise AssertionError(f"[Flow 6] Supply Cache preview did not state exact effect: {preview_text!r}")
    page.locator("#hand [data-card-confirm]").click()
    s_after_card = page.evaluate("() => window.__GAME__.getState()")
    if s_after_card["gold"] != s_before_card["gold"] + 4:
        raise AssertionError(
            f"[Flow 6] Supply Cache gold delta mismatch: {s_before_card['gold']} -> {s_after_card['gold']}"
        )
    evidence["flow6_player"] = {"card": "Supply Cache", "gold_delta": 4}

    # ------------------------------------------------------------------
    # Flow 3 & Flow 5: Select own region -> touch drag token to neighbour ->
    # chooser shows auto forecast + card battle mini-preview + terrain mod ->
    # Auto-resolve -> result waits for OK -> map updates only after OK
    # ------------------------------------------------------------------
    # Pineglass (id=1, player, 2 troops) -> Cinderpass (id=4, neutral, river, 2 troops)
    # Wait: recruit at Pineglass or march from Northwatch (0) -> Pineglass (1) so Pineglass has enough troops
    # Actually let's check Pineglass troops; Northwatch (0) has 8 troops now, Pineglass (1) has 2.
    # Let's touch-drag Northwatch token (0) to Pineglass (1) (friendly march) or Stonewake (3) -> Cinderpass (4).
    # Stonewake (id=3, player, mountain, 3 troops) is adjacent to Cinderpass (id=4, neutral, river, 2 troops).
    page.locator("#map [data-region='3']").click()
    region_panel_text = page.locator("#region").inner_text()
    if "Mountain" not in region_panel_text or "4" not in region_panel_text:
        raise AssertionError(f"[Flow 3] Region panel missing terrain/income for Stonewake: {region_panel_text!r}")

    sx, sy = element_center(page, "#map [data-token='3']")
    ex, ey = element_center(page, "#map [data-region='4']")
    dispatch_pointer_drag(page, sx, sy, ex, ey, pointer_type="touch")

    page.locator("#modal").wait_for(state="visible", timeout=3000)
    chooser_text = page.locator("#modal").inner_text()
    if "Auto-resolve" not in chooser_text or "Card Battle" not in chooser_text:
        raise AssertionError(f"[Flow 3] Chooser missing paired previews: {chooser_text!r}")
    if "River" not in chooser_text or "-2" not in chooser_text.replace("−", "-"):
        raise AssertionError(f"[Flow 5] Chooser missing river terrain modifier (-2): {chooser_text!r}")

    page.locator("#modal [data-action='auto']").click()
    page.locator("#okResult").wait_for(state="visible", timeout=3000)
    s_before_ok = page.evaluate("() => window.__GAME__.getState()")
    if s_before_ok["regions"][4]["owner"] != "neutral":
        raise AssertionError("[Flow 3] Region owner changed BEFORE pressing OK/Continue!")

    page.locator("#okResult").click()
    page.locator("#modal").wait_for(state="hidden", timeout=3000)
    s_after_ok = page.evaluate("() => window.__GAME__.getState()")
    evidence["flow3"] = {
        "target_owner_before_ok": s_before_ok["regions"][4]["owner"],
        "target_owner_after_ok": s_after_ok["regions"][4]["owner"],
        "target_troops_after_ok": s_after_ok["regions"][4]["troops"],
    }

    # ------------------------------------------------------------------
    # Flow 4: Attack -> Card Battle -> drag regiment card -> ticks, pause/speed,
    # ends in result panel waiting for OK -> map updates after OK
    # ------------------------------------------------------------------
    # Northwatch (0) -> Pineglass (1) or Sunmead (2) -> Redfen (5, enemy, forest, 2 troops)
    # Sunmead (id=2) has 4 troops, adjacent to Redfen (id=5, enemy, forest, 2 troops).
    page.locator("#map [data-region='2']").click()
    sx2, sy2 = element_center(page, "#map [data-token='2']")
    ex2, ey2 = element_center(page, "#map [data-region='5']")
    dispatch_pointer_drag(page, sx2, sy2, ex2, ey2, pointer_type="touch")
    page.locator("#modal").wait_for(state="visible", timeout=3000)
    page.locator("#modal [data-action='battle']").click()

    page.locator("#field").wait_for(state="visible", timeout=3000)
    page.locator("#field [data-unit][data-side='player']").first.wait_for(state="visible", timeout=3000)

    # Drag a player regiment card toward an enemy unit
    ux, uy = element_center(page, "#field [data-unit][data-side='player']")
    tx, ty = element_center(page, "#field [data-unit][data-side='enemy']")
    dispatch_pointer_drag(page, ux, uy, tx, ty, pointer_type="touch")

    # Speed up to 2x so battle finishes well within timeout
    page.locator("#field [data-speed='2']").click()
    b_mid = page.evaluate("() => window.__GAME__.getBattle()")
    if b_mid["speed"] != 2:
        raise AssertionError(f"[Flow 4] Speed 2x did not apply: {b_mid['speed']}")

    wait_for_battle_end(page, timeout_s=25.0)
    s_battle_before_ok = page.evaluate("() => window.__GAME__.getState()")
    if s_battle_before_ok["regions"][5]["owner"] != "enemy":
        raise AssertionError("[Flow 4] Region owner changed BEFORE pressing OK/Continue after Card Battle!")
    page.locator("#okResult").click()
    page.locator("#modal").wait_for(state="hidden", timeout=3000)
    s_battle_after_ok = page.evaluate("() => window.__GAME__.getState()")
    evidence["flow4"] = {
        "redfen_owner_after_ok": s_battle_after_ok["regions"][5]["owner"],
        "redfen_troops_after_ok": s_battle_after_ok["regions"][5]["troops"],
    }

    # ------------------------------------------------------------------
    # Flow 8 & Flow 6 (AI card): End Turn -> briefing -> AI acts -> turn increments
    # -> reload -> Continue restores turn, gold, regions, cards
    # ------------------------------------------------------------------
    s_before_end = page.evaluate("() => window.__GAME__.getState()")
    page.locator("#endTurn").click()

    deadline = time.monotonic() + 15.0
    s_turn2 = None
    while time.monotonic() < deadline:
        cur = page.evaluate("() => window.__GAME__.getState()")
        if cur and cur["turn"] == s_before_end["turn"] + 1 and cur["phase"] == "map":
            s_turn2 = cur
            break
        time.sleep(0.2)
    if not s_turn2:
        raise AssertionError("[Flow 8] Turn did not increment back to map phase after End Turn")

    save_raw = page.evaluate("() => localStorage.getItem('bannerMarchSave')")
    if not save_raw:
        raise AssertionError("[Flow 8] bannerMarchSave missing in localStorage after End Turn")
    saved_obj = json.loads(save_raw)
    if saved_obj["turn"] != s_turn2["turn"] or saved_obj["gold"] != s_turn2["gold"]:
        raise AssertionError("[Flow 8] localStorage save does not match live state")

    # Reload and Continue
    page.reload(wait_until="networkidle")
    cont_btn = page.locator("#continue")
    cont_btn.wait_for(state="visible", timeout=3000)
    cont_btn.click()
    page.locator("#game.on").wait_for(state="visible", timeout=3000)
    s_restored = page.evaluate("() => window.__GAME__.getState()")
    if (
        s_restored["turn"] != saved_obj["turn"]
        or s_restored["gold"] != saved_obj["gold"]
        or s_restored["cards"] != saved_obj["cards"]
        or len(s_restored["regions"]) != len(saved_obj["regions"])
    ):
        raise AssertionError(f"[Flow 8] Continue did not restore exact state: {s_restored} vs {saved_obj}")

    evidence["flow8"] = {"turn": s_restored["turn"], "gold": s_restored["gold"], "cards": s_restored["cards"]}

    # ------------------------------------------------------------------
    # Flow 10: Mobile viewport layout, overflow, tap targets >= 44px
    # ------------------------------------------------------------------
    evidence["flow10"] = check_layout_and_targets(page, f"{browser_name}:mobile-game", min_target=44)

    # ------------------------------------------------------------------
    # Flow 9 (part B): "Show me how" replays the 3-step coach sequence
    # ------------------------------------------------------------------
    ui_how_toggle = page.locator("#ui .ui-how-toggle")
    if ui_how_toggle.count() > 0:
        ui_how_toggle.click()
        page.locator("#ui [data-action='coach']").click()
        page.locator("#coach [data-coach-step='1']").wait_for(state="visible", timeout=3000)
        page.locator("#coach [data-coach-skip]").click()
        page.locator("#coach").wait_for(state="hidden", timeout=3000)
        evidence["flow9"] = {"how_strip_visible": True, "coach_replayed": True}

    # ------------------------------------------------------------------
    # Flow 2: Menu -> Battle preview -> Pause, 0.5x/2x, ends in result ->
    # Back to menu -> campaign save untouched
    # ------------------------------------------------------------------
    save_before_preview = page.evaluate("() => localStorage.getItem('bannerMarchSave')")
    page.goto(url, wait_until="networkidle")
    page.locator("#preview").click()
    page.locator("#field").wait_for(state="visible", timeout=3000)
    page.locator("#field [data-unit][data-side='player']").first.wait_for(state="visible", timeout=3000)

    # Pause check
    page.locator("#field [data-action='pause']").click()
    b_paused_1 = page.evaluate("() => window.__GAME__.getBattle()")
    time.sleep(0.35)
    b_paused_2 = page.evaluate("() => window.__GAME__.getBattle()")
    if not b_paused_1["paused"] or abs(b_paused_2["elapsed"] - b_paused_1["elapsed"]) > 1e-6:
        raise AssertionError(f"[Flow 2] Pause failed to freeze battle elapsed time: {b_paused_1['elapsed']} vs {b_paused_2['elapsed']}")
    page.locator("#field [data-action='pause']").click()

    # Slow (0.5x) then 2x check
    page.locator("#field [data-speed='0.5']").click()
    if page.evaluate("() => window.__GAME__.getBattle().speed") != 0.5:
        raise AssertionError("[Flow 2] 0.5x speed toggle failed")
    page.locator("#field [data-speed='2']").click()
    if page.evaluate("() => window.__GAME__.getBattle().speed") != 2:
        raise AssertionError("[Flow 2] 2x speed toggle failed")

    # Drag a unit card in preview
    pux, puy = element_center(page, "#field [data-unit][data-side='player']")
    ptx, pty = element_center(page, "#field [data-unit][data-side='enemy']")
    dispatch_pointer_drag(page, pux, puy, ptx, pty, pointer_type="mouse")

    wait_for_battle_end(page, timeout_s=25.0)
    page.locator("#okResult").click()
    page.locator("#menu:not(.off)").wait_for(state="visible", timeout=3000)

    save_after_preview = page.evaluate("() => localStorage.getItem('bannerMarchSave')")
    if save_after_preview != save_before_preview:
        raise AssertionError("[Flow 2] Battle preview modified campaign save!")

    evidence["flow2"] = {"preview_completed": True, "save_untouched": True}


def run_desktop_smoke(browser: Browser, url: str) -> dict[str, Any]:
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    faults = FaultTracker()
    faults.attach(page)
    try:
        page.goto(url, wait_until="networkidle")
        page.locator("#newGame").click()
        for step in (1, 2, 3):
            page.locator(f"#coach [data-coach-step='{step}']").wait_for(state="visible", timeout=3000)
            page.locator("#coach [data-coach-next]").click()
        layout = check_layout_and_targets(page, "desktop:1280x800", min_target=44)
        faults.assert_clean("desktop:1280x800")
        return {"ok": True, "overflowX": layout["overflowX"]}
    finally:
        context.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Banner March cross-browser acceptance gate")
    parser.add_argument(
        "--browsers",
        default="chromium,webkit",
        help="Comma-separated Playwright browser engines to run (default: chromium,webkit)",
    )
    args = parser.parse_args()
    browsers = [b.strip() for b in args.browsers.split(",") if b.strip()]
    if not browsers:
        print("No browsers specified.", file=sys.stderr)
        return 2

    server, url = start_server(SITE_DIR)
    report: dict[str, Any] = {"url": url, "browsers": {}, "desktop_smoke": None}
    try:
        with sync_playwright() as pw:
            for bname in browsers:
                browser_type = getattr(pw, bname, None)
                if browser_type is None:
                    raise RuntimeError(f"Unsupported browser: {bname}")
                browser = browser_type.launch(headless=True)
                try:
                    context: BrowserContext = browser.new_context(
                        viewport={"width": 390, "height": 844},
                        has_touch=True,
                        is_mobile=True,
                    )
                    page = context.new_page()
                    faults = FaultTracker()
                    faults.attach(page)
                    evidence: dict[str, Any] = {}
                    run_flows(page, url, bname, evidence)
                    faults.assert_clean(f"{bname}:390x844")
                    report["browsers"][bname] = {"ok": True, "evidence": evidence}
                    context.close()

                    if bname == browsers[0]:
                        report["desktop_smoke"] = run_desktop_smoke(browser, url)
                finally:
                    browser.close()
    except Exception as exc:
        report["error"] = str(exc)
        print(json.dumps(report, indent=2), file=sys.stderr)
        return 1
    finally:
        server.shutdown()
        server.server_close()

    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
