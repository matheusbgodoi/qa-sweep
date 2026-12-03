# Native shells, devices and desktop apps

The CLI measures web layout. Use these when the product ships beyond a browser
tab, or when a real device matters (gestures, keyboard, notch, performance).

## iOS

- **Playwright WebKit** (default `layout --engine webkit`) = iOS Safari's engine,
  works on http://localhost. First choice for local builds.
- **iOS Simulator** for HTTPS URLs, PWAs, WKWebView apps and native apps:
  `xcrun simctl list devices`, `xcrun simctl boot "<device>"`,
  `xcrun simctl openurl booted https://…`, `xcrun simctl io booted screenshot shot.png`.
  It forces HTTPS for `http://` URLs — expose the local build over HTTPS
  (e.g. a tunnel) or test a preview deploy.
- Web Inspector: Safari › Develop › Simulator to debug the page inside.
- Native apps: build and run tests with `xcodebuild test -scheme <s> -destination
  'platform=iOS Simulator,name=<device>'`; use Xcode's own tooling/MCP if your agent
  has it.

## Android

- Emulator: `emulator -list-avds`, `emulator -avd <name>`.
- Reach the host's localhost from the emulator at `10.0.2.2`, or forward:
  `adb reverse tcp:3200 tcp:3200`.
- Open: `adb shell am start -a android.intent.action.VIEW -d http://127.0.0.1:3200`.
- Screenshot: `adb exec-out screencap -p > shot.png`. Logs: `adb logcat`.
- Debug the page: `chrome://inspect` on the host.

## Real devices

Serve on the LAN (`HOSTNAME=0.0.0.0`) only for the session, on a trusted
network, and stop it afterwards. Prefer HTTPS previews over exposing a laptop.

## Desktop apps

- **Electron/Tauri**: Playwright can drive Electron (`_electron.launch`); measure
  the renderer with the same rules (window sizes 1024×768 up to 1920×1080, plus
  the minimum window size the app allows).
- **Native desktop**: drive through the OS accessibility tree (macOS
  Accessibility / Windows UI Automation) rather than pixel clicks; test the
  minimum window size, 125%/150% display scaling on Windows, dark mode and
  keyboard-only use.

## Always

- Record device, OS version, browser/app version and build SHA with each finding.
- Never sign in to real customer accounts on test devices; use seeded accounts.
