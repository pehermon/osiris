# Osiris for iPhone

A native iPhone app made from Osiris. It has no server: the phone reads every
public source itself.

- `engine/` bundles the website's own API routes (`src/app/api`) into one script
  that runs in a hidden web view. `src/app/` turns every feed and tool into the
  few shapes the app draws. The routes themselves are not changed, so new
  sources added to the website reach the app with the next build.
- `OsirisCore/` has those shapes in Swift, the countdowns for the Dynamic
  Island, and the earthquake watch near saved places.
- `App/` is the app, in SwiftUI, with MapLibre Native for the map.
- `Widgets/` is the Dynamic Island and Lock Screen countdown.

## Build

    npm ci --ignore-scripts && npm ci --prefix ios/engine
    npm run build --prefix ios/engine
    cd ios && xcodegen generate && open Osiris.xcodeproj

## Test

    npm test --prefix ios/engine        # the engine, on recorded answers
    npm run live --prefix ios/engine    # which public sources answer today
    swift test --package-path ios/OsirisCore

`.github/workflows/ios.yml` does all of it on every push to `iphone`, takes
pictures of each screen on a simulated iPhone 16, and publishes the app.

## Install on an iPhone with Xcode, free

1. Download `Osiris-Xcode.zip` from the release named "Osiris for iPhone",
   open it, and open `Osiris.xcodeproj`.
2. In Xcode, Settings, Accounts, add your Apple Account.
3. Pick your Personal Team under Signing & Capabilities for both targets,
   Osiris and OsirisWidgets.
4. Connect the iPhone, choose it at the top, and press Run.

A free Apple Account signs for seven days; press Run again to renew it.

## Install on an iPhone with SideStore, free

1. Install [SideStore](https://sidestore.io) once, with a computer and a cable.
2. In SideStore, open Sources and add
   `https://github.com/OWNER/osiris/releases/download/iphone/source.json`,
   with the name of the fork's owner in place of OWNER.
3. Install Osiris from it. New versions appear there by themselves.

With a free Apple ID the app has to be refreshed every seven days, which
SideStore does on the phone.

MIT, like Osiris itself: © 2026 simplifaisoul. See `LICENSE`.
