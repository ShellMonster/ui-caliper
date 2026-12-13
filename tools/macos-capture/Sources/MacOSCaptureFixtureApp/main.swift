import AppKit
import Foundation

/// Minimal, disposable, non-sensitive native AppKit fixture app for local macOS capture testing.
/// Contains a titlebar, toolbar, sidebar list, buttons, text/secure inputs, and a clipped control.
@MainActor
final class FixtureAppDelegate: NSObject, NSApplicationDelegate, NSToolbarDelegate, NSTableViewDataSource, NSTableViewDelegate {
    private let windowTitle: String
    private let width: CGFloat
    private let height: CGFloat
    private let originX: CGFloat?
    private let originY: CGFloat?
    private let durationSec: Double
    private var window: NSWindow?
    private let listItems = ["Overview", "Typography", "Spacing", "Alignment", "Contrast"]

    init(
        windowTitle: String,
        width: CGFloat,
        height: CGFloat,
        originX: CGFloat?,
        originY: CGFloat?,
        durationSec: Double
    ) {
        self.windowTitle = windowTitle
        self.width = width
        self.height = height
        self.originX = originX
        self.originY = originY
        self.durationSec = durationSec
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let frame = NSRect(
            x: originX ?? 160,
            y: originY ?? 160,
            width: width,
            height: height
        )

        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        let win = NSWindow(contentRect: frame, styleMask: style, backing: .buffered, defer: false)
        win.title = windowTitle
        win.identifier = NSUserInterfaceItemIdentifier("fixture-main-window")
        win.isReleasedWhenClosed = false

        let toolbar = NSToolbar(identifier: "fixture-toolbar")
        toolbar.delegate = self
        toolbar.displayMode = .iconAndLabel
        win.toolbar = toolbar

        let rootView = NSView(frame: NSRect(x: 0, y: 0, width: width, height: height))
        rootView.identifier = NSUserInterfaceItemIdentifier("fixture-content-root")

        // Left sidebar list
        let scrollView = NSScrollView(frame: NSRect(x: 16, y: 16, width: 180, height: max(120, height - 32)))
        scrollView.hasVerticalScroller = true
        scrollView.borderType = .bezelBorder
        scrollView.identifier = NSUserInterfaceItemIdentifier("fixture-sidebar-scroll")

        let tableView = NSTableView(frame: scrollView.bounds)
        tableView.identifier = NSUserInterfaceItemIdentifier("fixture-sidebar-list")
        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("section"))
        column.title = "Sections"
        column.width = 160
        tableView.addTableColumn(column)
        tableView.headerView = nil
        tableView.dataSource = self
        tableView.delegate = self
        scrollView.documentView = tableView
        rootView.addSubview(scrollView)

        // Main panel
        let contentX: CGFloat = 216
        let heading = NSTextField(labelWithString: "Synthetic Layout Surface")
        heading.font = NSFont.boldSystemFont(ofSize: 18)
        heading.frame = NSRect(x: contentX, y: height - 56, width: 280, height: 26)
        heading.identifier = NSUserInterfaceItemIdentifier("fixture-heading")
        rootView.addSubview(heading)

        let primaryButton = NSButton(title: "Run Check", target: nil, action: nil)
        primaryButton.bezelStyle = .rounded
        primaryButton.frame = NSRect(x: contentX, y: height - 104, width: 120, height: 32)
        primaryButton.identifier = NSUserInterfaceItemIdentifier("fixture-btn-primary")
        rootView.addSubview(primaryButton)

        let secondaryButton = NSButton(title: "Reset", target: nil, action: nil)
        secondaryButton.bezelStyle = .rounded
        secondaryButton.frame = NSRect(x: contentX + 132, y: height - 104, width: 96, height: 32)
        secondaryButton.identifier = NSUserInterfaceItemIdentifier("fixture-btn-secondary")
        rootView.addSubview(secondaryButton)

        let textField = NSTextField(string: "synthetic-note-value")
        textField.frame = NSRect(x: contentX, y: height - 152, width: 228, height: 24)
        textField.identifier = NSUserInterfaceItemIdentifier("fixture-text-field")
        rootView.addSubview(textField)

        let secureField = NSSecureTextField(string: "synthetic-placeholder-secret")
        secureField.frame = NSRect(x: contentX, y: height - 188, width: 228, height: 24)
        secureField.identifier = NSUserInterfaceItemIdentifier("fixture-secure-field")
        rootView.addSubview(secureField)

        // Intentionally clipped control extending past the right edge of the window
        let clippedButton = NSButton(title: "Overflow Edge", target: nil, action: nil)
        clippedButton.bezelStyle = .rounded
        clippedButton.frame = NSRect(x: width - 60, y: 24, width: 120, height: 32)
        clippedButton.identifier = NSUserInterfaceItemIdentifier("fixture-btn-clipped")
        rootView.addSubview(clippedButton)

        win.contentView = rootView
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        self.window = win

        struct FixtureLaunchInfo: Encodable {
            let pid: Int32
            let windowId: UInt32
            let title: String
        }

        let pid = ProcessInfo.processInfo.processIdentifier
        let windowId = UInt32(win.windowNumber)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        if let data = try? encoder.encode(FixtureLaunchInfo(pid: pid, windowId: windowId, title: windowTitle)),
           let info = String(data: data, encoding: .utf8) {
            print(info)
        }
        fflush(stdout)

        if durationSec > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + durationSec) {
                NSApp.terminate(nil)
            }
        }
    }

    // MARK: - NSToolbarDelegate

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [
            NSToolbarItem.Identifier("fixture.refresh"),
            NSToolbarItem.Identifier("fixture.filter"),
            .flexibleSpace,
            NSToolbarItem.Identifier("fixture.export"),
        ]
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        toolbarAllowedItemIdentifiers(toolbar)
    }

    func toolbar(
        _ toolbar: NSToolbar,
        itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
        willBeInsertedIntoToolbar flag: Bool
    ) -> NSToolbarItem? {
        let item = NSToolbarItem(itemIdentifier: itemIdentifier)
        switch itemIdentifier.rawValue {
        case "fixture.refresh":
            item.label = "Refresh"
            let btn = NSButton(title: "Refresh", target: nil, action: nil)
            btn.bezelStyle = .texturedRounded
            item.view = btn
        case "fixture.filter":
            item.label = "Filter"
            let btn = NSButton(title: "Filter", target: nil, action: nil)
            btn.bezelStyle = .texturedRounded
            item.view = btn
        case "fixture.export":
            item.label = "Export"
            let btn = NSButton(title: "Export", target: nil, action: nil)
            btn.bezelStyle = .texturedRounded
            item.view = btn
        default:
            return nil
        }
        return item
    }

    // MARK: - NSTableViewDataSource & Delegate

    func numberOfRows(in tableView: NSTableView) -> Int {
        listItems.count
    }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let label = NSTextField(labelWithString: listItems[row])
        label.identifier = NSUserInterfaceItemIdentifier("fixture-list-item-\(row)")
        return label
    }
}

private func parseDoubleArg(_ args: [String], flag: String) -> Double? {
    guard let idx = args.firstIndex(of: flag), idx + 1 < args.count else { return nil }
    return Double(args[idx + 1])
}

private func parseStringArg(_ args: [String], flag: String) -> String? {
    guard let idx = args.firstIndex(of: flag), idx + 1 < args.count else { return nil }
    return args[idx + 1]
}

@main
struct MacOSCaptureFixtureAppMain {
    @MainActor
    static func main() {
        let args = Array(CommandLine.arguments.dropFirst())
        if args.contains("--help") || args.contains("-h") {
            let help = """
            ui-caliper-macos-fixture-app
            Opens a disposable, non-sensitive native macOS window for capture verification.
            Options:
              --title <string>         Window title (default: "UI Caliper Synthetic Fixture")
              --width <pt>             Window width (default: 720)
              --height <pt>            Window height (default: 460)
              --x <pt>                 Window Cocoa X origin
              --y <pt>                 Window Cocoa Y origin
              --duration-sec <double>  Auto-exit timeout in seconds (default: 15, 0 = stay open)
            """
            print(help)
            return
        }

        let app = NSApplication.shared
        app.setActivationPolicy(.regular)

        let delegate = FixtureAppDelegate(
            windowTitle: parseStringArg(args, flag: "--title") ?? "UI Caliper Synthetic Fixture",
            width: CGFloat(parseDoubleArg(args, flag: "--width") ?? 720),
            height: CGFloat(parseDoubleArg(args, flag: "--height") ?? 460),
            originX: parseDoubleArg(args, flag: "--x").map { CGFloat($0) },
            originY: parseDoubleArg(args, flag: "--y").map { CGFloat($0) },
            durationSec: parseDoubleArg(args, flag: "--duration-sec") ?? 15
        )
        app.delegate = delegate
        app.run()
    }
}
