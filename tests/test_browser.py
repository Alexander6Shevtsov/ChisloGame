"""Браузерные проверки собранного сайта. Требуется Playwright и Chromium."""
import functools
import http.server
import json
import os
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT / 'dist')
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
address = f'http://127.0.0.1:{server.server_port}/'

try:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
        for width, height in [(390,844),(820,1180),(1280,900)]:
            context = browser.new_context(viewport={'width':width,'height':height}, accept_downloads=True)
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(address)
            expect(page.locator('#add-player')).to_be_visible()
            page.get_by_label('Имя игрока 1', exact=True).fill('Алекс')
            page.locator('#add-player').click()
            page.get_by_label('Имя игрока 2', exact=True).fill('Анна')
            expect(page.locator('[data-game-mode="mixed"]')).to_have_attribute('aria-pressed', 'true')
            page.locator('[data-game-mode="nostalgia"]').click()
            expect(page.locator('[data-game-mode="nostalgia"]')).to_have_attribute('aria-pressed', 'true')
            page.reload()
            expect(page.locator('[data-game-mode="nostalgia"]')).to_have_attribute('aria-pressed', 'true')
            page.locator('#start-button').click()
            expect(page.locator('#reveal-button')).to_be_visible()
            assert page.evaluate('state.session.questionIds.every(identifier => questionLookup.get(identifier).mode === "nostalgia")')
            expect(page.locator('.game-heading .eyebrow')).to_contain_text('Нам за 30')
            page.locator('#reveal-button').click()
            page.locator('.winner-button').nth(0).click()
            page.locator('.winner-button').nth(1).click()
            page.reload()
            expect(page.locator('.winner-button.is-selected')).to_have_count(2)
            page.locator('#award-points-button').click()
            stored = page.evaluate('JSON.parse(localStorage.getItem("chislo_guess_v2"))')
            assert [player['points'] for player in stored['session']['players']] == [1,1]
            assert len(stored['seenQuestionIds']) == 2
            page.locator('#backup-button').click()
            with page.expect_download() as downloaded:
                page.locator('#backup-export').click()
            with tempfile.TemporaryDirectory() as folder:
                saved_path = Path(folder) / 'save.json'
                downloaded.value.save_as(saved_path)
                data = json.loads(saved_path.read_text())
                assert data['state'] == stored
                new_context = browser.new_context(viewport={'width':width,'height':height})
                new_page = new_context.new_page()
                new_page.goto(address)
                new_page.locator('#backup-button').click()
                new_page.locator('#backup-file').set_input_files(saved_path)
                new_page.locator('#confirmation-accept').click()
                expect(new_page.locator('#reveal-button')).to_be_visible()
                assert new_page.evaluate('JSON.parse(localStorage.getItem("chislo_guess_v2"))') == stored
                new_page.locator('#backup-button').click()
                data['state']['session']['players'][0]['points'] = 999
                saved_path.write_text(json.dumps(data))
                new_page.locator('#backup-file').set_input_files(saved_path)
                expect(new_page.locator('#backup-status')).to_contain_text('Очки не совпадают')
                assert new_page.evaluate('JSON.parse(localStorage.getItem("chislo_guess_v2"))') == stored
                new_context.close()
            page.locator('#backup-close').click()
            page.locator('#undo-button').click()
            expect(page.locator('.winner-button.is-selected')).to_have_count(2)
            assert page.evaluate('JSON.parse(localStorage.getItem("chislo_guess_v2")).session.players.map(player=>player.points)') == [0,0]
            page.locator('#award-points-button').click()
            page.locator('#skip-button').click()
            page.locator('#finish-button').click()
            page.locator('#confirmation-accept').click()
            expect(page.locator('.victory-fireworks')).to_have_count(1)
            page.locator('#fireworks-toggle').click()
            expect(page.locator('.victory-fireworks')).to_have_count(0)
            page.locator('#fireworks-toggle').click()
            expect(page.locator('.victory-fireworks')).to_have_count(1)
            page.locator('#change-players').click()
            expect(page.locator('.victory-fireworks')).to_have_count(0)
            page.locator('#sound-toggle').click()
            expect(page.locator('#sound-toggle')).to_have_attribute('aria-pressed','false')
            page.reload()
            expect(page.locator('#sound-toggle')).to_have_attribute('aria-pressed','false')
            page.locator('#start-button').click()
            page.locator('#reveal-button').click()
            expect(page.locator('.exact-button').nth(0)).to_be_disabled()
            page.locator('.winner-button').nth(0).click()
            page.locator('.winner-button').nth(1).click()
            page.locator('.exact-button').nth(0).click()
            page.reload()
            expect(page.locator('.exact-button').nth(0)).to_have_attribute('aria-pressed','true')
            page.locator('#award-points-button').click()
            assert page.evaluate('state.session.players.map(player=>player.points)') == [2,1]
            page.locator('#undo-button').click()
            expect(page.locator('.exact-button').nth(0)).to_have_attribute('aria-pressed','true')
            assert page.evaluate('state.session.players.map(player=>player.points)') == [0,0]
            page.locator('.winner-button').nth(0).click()
            expect(page.locator('.exact-button').nth(0)).to_be_disabled()
            expect(page.locator('.exact-button').nth(0)).to_have_attribute('aria-pressed','false')
            page.locator('.winner-button').nth(0).click()
            page.locator('.exact-button').nth(0).click()
            page.locator('#award-points-button').click()
            for round_number in range(2):
                page.locator('#reveal-button').click()
                page.locator('.winner-button').nth(0).click()
                page.locator('#award-points-button').click()
            expect(page.locator('.streak-banner')).to_contain_text('Алекс — 3 подряд')
            assert page.evaluate('state.session.players.map(player=>player.points)') == [4,1]
            page.locator('#skip-button').click()
            expect(page.locator('.streak-banner')).to_have_count(0)
            page.locator('#leave-button').click()
            page.locator('#confirmation-accept').click()

            expect(page.locator('#start-button')).to_be_visible()
            previous_seen = page.evaluate('JSON.parse(localStorage.getItem("chislo_guess_v2")).seenQuestionIds')
            page.locator('[data-game-mode="modern"]').click()
            page.locator('#start-button').click()
            assert page.evaluate('state.session.questionIds.every(identifier => questionLookup.get(identifier).mode === "modern")')
            assert not (set(previous_seen) & set(page.evaluate('state.session.questionIds')))
            page.locator('#leave-button').click()
            page.locator('#confirmation-accept').click()
            page.locator('[data-game-mode="kids"]').click()
            expect(page.locator('[data-game-mode="kids"]')).to_have_attribute('aria-pressed', 'true')
            page.reload()
            expect(page.locator('[data-game-mode="kids"]')).to_have_attribute('aria-pressed', 'true')
            page.locator('#start-button').click()
            expect(page.locator('.game-heading .eyebrow')).to_contain_text('С детьми')
            assert page.evaluate('state.session.questionIds.every(identifier => questionLookup.get(identifier).mode === "kids")')
            family_seen = page.evaluate('state.seenQuestionIds.slice()')
            page.locator('#leave-button').click()
            page.locator('#confirmation-accept').click()
            page.locator('[data-game-mode="mixed"]').click()
            expect(page.locator('[data-game-mode="mixed"]')).to_have_attribute('aria-pressed', 'true')
            page.locator('#start-button').click()
            assert not (set(family_seen) & set(page.evaluate('state.session.questionIds')))
            page.locator('#leave-button').click()
            page.locator('#confirmation-accept').click()
            expect(page.locator('[data-seconds="0"]')).to_have_attribute('aria-pressed','true')
            for duration in (30,60,15):
                page.locator(f'[data-seconds="{duration}"]').click()
                expect(page.locator(f'[data-seconds="{duration}"]')).to_have_attribute('aria-pressed','true')
            page.reload()
            expect(page.locator('[data-seconds="15"]')).to_have_attribute('aria-pressed','true')
            page.locator('#start-button').click()
            expect(page.locator('#answer-timer')).to_be_visible()
            deadline = page.evaluate('state.session.timerDeadline')
            page.reload()
            assert page.evaluate('state.session.timerDeadline') == deadline
            page.evaluate('state.session.timerDeadline = Date.now() + 1000; saveState()')
            expect(page.locator('#timer-label')).to_contain_text('Время вышло',timeout=5000)
            expect(page.locator('#winner-panel')).to_be_visible()
            assert page.evaluate('state.session.players.every(player=>player.points===0)')
            assert page.evaluate('state.session.timerDeadline') is None
            page.reload()
            expect(page.locator('#timer-label')).to_contain_text('Время вышло')
            page.locator('.winner-button').nth(0).click()
            page.locator('#award-points-button').click()
            assert page.evaluate('state.session.timerDeadline > Date.now()')
            expect(page.locator('#timer-label')).to_contain_text('Время на ответ')
            page.locator('#reveal-button').click()
            expect(page.locator('#timer-label')).to_contain_text('Ответ открыт')
            assert page.evaluate('state.session.timerDeadline') is None
            page.locator('#skip-button').click()
            assert page.evaluate('state.session.timerDeadline > Date.now()')
            page.locator('#finish-button').click()
            page.locator('#confirmation-accept').click()
            expect(page.locator('#answer-timer')).to_have_count(0)
            assert page.evaluate('timerInterval === null && state.session.timerDeadline === null')
            page.locator('#change-players').click()
            page.locator('[data-seconds="0"]').click()
            page.locator('#start-button').click()
            expect(page.locator('#answer-timer')).to_have_count(0)
            page.locator('#leave-button').click()
            page.locator('#confirmation-accept').click()
            page.evaluate('navigator.serviceWorker.ready')
            page.wait_for_function('!!navigator.serviceWorker.controller')
            context.set_offline(True)
            page.reload()
            expect(page.locator('#start-button')).to_be_visible()
            assert not errors, errors
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
            print(f'OK: {width}×{height}, мультивыбор, очки, отмена, пропуск, экспорт/импорт, повреждённый файл, салют, офлайн')
            context.close()
        browser.close()
finally:
    server.shutdown()
