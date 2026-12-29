import XCTest

/// Walks through the app on live data and keeps a picture of every screen.
/// What it checks is that each screen opens and shows something; the pictures are for looking at.
final class ScreenTests: XCTestCase {
    @MainActor private func launch(at: String, layers: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-osiris.at", at, "-osiris.layers", layers]
        app.launch()
        return app
    }
    @MainActor private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name; a.lifetime = .keepAlways
        add(a)
    }
    @MainActor private func wait(_ s: TimeInterval) { RunLoop.current.run(until: .now + s) }

    @MainActor func test1World() {
        let app = launch(at: "25,-20,1.6", layers: "earthquakes,war_zones,sat_science,cables")
        XCTAssertTrue(app.buttons["search"].waitForExistence(timeout: 20))
        wait(25); shot("01-world")
        app.buttons["bar.layers"].tap(); wait(3); shot("02-layers")
        app.buttons["close"].firstMatch.tap(); wait(1)
        app.buttons["bar.feed"].tap(); wait(15); shot("03-feed")
    }
    @MainActor func test2Flights() {
        let app = launch(at: "40.7,-74,8", layers: "flights")
        wait(60); shot("04-flights")
        // The middle of the screen is over New York: tap outward until an aircraft answers.
        let map = app.windows.firstMatch
        for (x, y) in [(0.5, 0.45), (0.4, 0.4), (0.6, 0.5), (0.45, 0.55), (0.6, 0.35), (0.35, 0.5), (0.7, 0.45), (0.3, 0.35), (0.5, 0.6), (0.2, 0.45), (0.8, 0.4), (0.25, 0.6), (0.75, 0.55), (0.5, 0.3), (0.15, 0.3), (0.85, 0.65), (0.4, 0.68), (0.65, 0.65)] {
            map.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap(); wait(2)
            // The button goes away again when the flight has no published route.
            if app.buttons["follow"].exists { wait(6); if app.buttons["follow"].exists { break } }
        }
        wait(10); shot("05-flight")
        XCTAssertTrue(app.buttons["follow"].exists, "No aircraft was found by tapping")
        if app.buttons["follow"].exists, app.buttons["follow"].isEnabled {
            app.buttons["follow"].tap(); wait(6); shot("06-following")
            XCUIDevice.shared.press(.home); wait(45); shot("07-island")
            // Pressed for a moment, the island opens.
            XCUIApplication(bundleIdentifier: "com.apple.springboard").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.035)).press(forDuration: 1.5)
            shot("24-island-open"); wait(20); shot("25-island-later")
        }
    }
    @MainActor func test3Search() {
        let app = launch(at: "18.5,-69.9,5", layers: "earthquakes,flights,rain,day_night")
        wait(45); shot("08-rain")
        app.buttons["search"].tap()
        let field = app.textFields["search.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap(); field.typeText("Santo Domingo"); wait(6); shot("09-search")
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 13)); field.typeText("8.8.8.8"); wait(4); shot("10-search-ip")
    }
    @MainActor func test4Tools() {
        let app = launch(at: "35,30,3", layers: "war_zones,frontlines")
        XCTAssertTrue(app.buttons["bar.tools"].waitForExistence(timeout: 20))
        wait(25); shot("11-war")
        app.buttons["bar.tools"].tap(); wait(2); shot("12-tools")
        open(app, "tool.forecasts"); wait(2); shot("16-forecasts"); back(app)
        open(app, "tool.markets"); wait(15); shot("13-markets"); back(app)
        open(app, "tool.space_weather"); wait(20); shot("14-space-weather"); back(app)
        open(app, "tool.dns")
        let f = app.textFields["tool.field"]
        if f.waitForExistence(timeout: 5) { f.tap(); f.typeText("example.com\n"); wait(10); shot("15-dns") }
        back(app)
        if app.buttons["settings"].exists { app.buttons["settings"].tap(); wait(2); shot("17-settings") }
    }
    @MainActor func test5CamerasAndRelief() {
        let app = launch(at: "51.5,-0.12,11", layers: "cctv")
        wait(45); shot("18-cameras")
        let map = app.windows.firstMatch
        for (x, y) in [(0.5, 0.45), (0.4, 0.4), (0.6, 0.5), (0.45, 0.3), (0.6, 0.35)] {
            map.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap(); wait(2)
            if app.staticTexts["Operator"].exists || app.staticTexts["Picture"].exists { break }
        }
        wait(8); shot("19-camera")
        let second = launch(at: "45.9,7.6,8", layers: "relief,clouds")
        XCTAssertTrue(second.buttons["search"].waitForExistence(timeout: 20)); wait(15); shot("20-relief")
        second.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)).press(forDuration: 1.2); wait(10); shot("21-what-is-here")
    }

    /// Every layer at once, those a person may never combine included: none of them may stop the app.
    @MainActor func test6Everything() {
        let app = launch(at: "35,15,4", layers: "all")
        XCTAssertTrue(app.buttons["search"].waitForExistence(timeout: 20))
        wait(60); shot("22-everything")
        XCTAssertEqual(app.state, .runningForeground)
        app.buttons["bar.layers"].tap(); wait(3); shot("23-layers-on")
    }

    @MainActor private func open(_ app: XCUIApplication, _ id: String) {
        let b = app.descendants(matching: .any)[id].firstMatch
        for _ in 0..<8 where !(b.exists && b.isHittable) { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(b.exists, "\(id) is not in the list")
        b.tap()
    }
    @MainActor private func back(_ app: XCUIApplication) { let b = app.navigationBars.buttons.element(boundBy: 0); if b.exists { b.tap() }; wait(1) }
}
