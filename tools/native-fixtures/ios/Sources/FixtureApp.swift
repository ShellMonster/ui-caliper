import SwiftUI

enum FixtureScenario: String, CaseIterable, Identifiable {
    case largeFont = "LargeFont"
    case navTitle = "NavTitle"
    case semanticMerge = "Merge"
    case rtl = "RTL"

    var id: String { rawValue }
}

enum FixtureMode: String, CaseIterable, Identifiable {
    case baseline = "Baseline"
    case fault = "Fault"

    var id: String { rawValue }
}

@main
struct LayoutLabFixtureApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

struct ContentView: View {
    @State private var scenario: FixtureScenario = .largeFont
    @State private var mode: FixtureMode = .baseline
    @State private var rtlAddress: String = ""
    @State private var showRtlMenu: Bool = true
    @State private var tapCount: Int = 0

    private var activeNavTitle: String {
        switch scenario {
        case .navTitle:
            return mode == .baseline
                ? "Workspace"
                : "Account Security & Billing Preferences Overview"
        case .largeFont:
            return "Large Font Buttons"
        case .semanticMerge:
            return "Semantic Merge"
        case .rtl:
            return "إعدادات الحساب — 账户安全"
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                controlBar
                Divider()
                ScrollView {
                    scenarioContent
                        .padding(.vertical, 8)
                }
            }
            .navigationTitle(activeNavTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(scenario == .rtl ? "رجوع" : "Done") {
                        tapCount += 1
                    }
                    .accessibilityIdentifier("nav_action_btn")
                }
            }
        }
    }

    private var controlBar: some View {
        VStack(spacing: 8) {
            Picker("Scenario", selection: $scenario) {
                ForEach(FixtureScenario.allCases) { item in
                    Text(item.rawValue).tag(item)
                }
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("picker_scenario")

            Picker("Mode", selection: $mode) {
                ForEach(FixtureMode.allCases) { item in
                    Text(item.rawValue).tag(item)
                }
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("picker_mode")
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }

    @ViewBuilder
    private var scenarioContent: some View {
        switch scenario {
        case .largeFont:
            largeFontScenario
        case .navTitle:
            navTitleScenario
        case .semanticMerge:
            semanticMergeScenario
        case .rtl:
            rtlScenario
        }
    }

    // Scenario 1: Multi-line wrapped buttons under local Accessibility3 Dynamic Type.
    // Reproduces #27 GAP-1 (Button height > 68 pt) without changing system settings.
    private var largeFontScenario: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button(action: { tapCount += 1 }) {
                Text("Confirm multi-line large font action request")
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color.blue.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("btn_large_primary")

            Button(action: { tapCount += 1 }) {
                Text("Export detailed accessibility layout summary")
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color.indigo.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .padding(.leading, mode == .fault ? 8 : 0)
            .accessibilityIdentifier("btn_large_secondary")

            Button(action: { tapCount += 1 }) {
                Text("Review wrapped secondary confirmation step")
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color.teal.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .padding(.top, mode == .fault ? -22 : 0)
            .accessibilityIdentifier("btn_large_tertiary")
        }
        .padding(.horizontal, 16)
        .environment(\.dynamicTypeSize, .accessibility3)
    }

    // Scenario 2: Short vs long (> 36 chars) NavigationBar title.
    // Reproduces #27 GAP-3 (iOS StaticText title cap: 36 chars / 260 pt).
    private var navTitleScenario: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(mode == .baseline
                 ? "Baseline title: 9 chars (Workspace)"
                 : "Fault title: 47 chars (exceeds 36-char adapter cap)")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("nav_title_note")

            Button(action: { tapCount += 1 }) {
                Text("Verify Navigation Title Geometry")
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(Color.blue.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("btn_nav_verify")
        }
        .padding(.horizontal, 16)
    }

    // Scenario 3: SwiftUI Button child semantic merging vs explicit .contain container.
    // Compares real SwiftUI AX output against #27 swiftui-semantic-merge.ios.idb.json.
    private var semanticMergeScenario: some View {
        VStack(alignment: .leading, spacing: 12) {
            mergedRowButton(
                id: "row_merge_account",
                icon: "person.crop.circle",
                title: "Account Plan",
                subtitle: "Standard workspace tier"
            )

            mergedRowButton(
                id: "row_merge_billing",
                icon: "creditcard",
                title: "Billing History",
                subtitle: "Monthly statements"
            )
            .padding(.leading, mode == .fault ? 8 : 0)

            mergedRowButton(
                id: "row_merge_security",
                icon: "lock.shield",
                title: "Security Keys",
                subtitle: "Hardware tokens"
            )
            .padding(.top, mode == .fault ? -20 : 0)

            HStack(spacing: 10) {
                Image(systemName: "slider.horizontal.3")
                    .frame(width: 24, height: 24)
                    .accessibilityHidden(true)
                Text("Unmerged Container Row")
                    .font(.body)
                Spacer()
                Button("Edit") {
                    tapCount += 1
                }
                .frame(minWidth: 56, minHeight: 44)
                .background(Color.orange.opacity(0.16), in: RoundedRectangle(cornerRadius: 8))
                .accessibilityIdentifier("btn_inner_edit")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color.gray.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("row_contain_comparison")
        }
        .padding(.horizontal, 16)
    }

    private func mergedRowButton(
        id: String,
        icon: String,
        title: String,
        subtitle: String
    ) -> some View {
        Button(action: { tapCount += 1 }) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.title3)
                    .frame(width: 28, height: 28)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.body.weight(.medium))
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(Color.gray.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    // Scenario 4: Local RTL layoutDirection + local Accessibility1 font + bilingual text.
    // Reproduces #27 rtl-long-text-large-font without changing system locale or font size.
    private var rtlScenario: some View {
        VStack(alignment: .leading, spacing: 14) {
            Button(action: { tapCount += 1 }) {
                Text("تأكيد الطلب — 确认提交双语长文本订单 Confirm")
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(width: 312, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(Color.blue.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("btn_rtl_primary")

            Button(action: { tapCount += 1 }) {
                Text("تصدير التقرير — 导出中英文混合报表 Export")
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(width: 288, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(Color.green.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)
            .padding(.leading, mode == .fault ? 6 : 0)
            .accessibilityIdentifier("btn_rtl_secondary")

            TextField("عنوان الشحن / 收件地址", text: $rtlAddress)
                .textFieldStyle(.roundedBorder)
                .frame(width: 312, height: 48)
                .accessibilityIdentifier("field_rtl_address")

            HStack {
                Spacer()
                Button("المزيد") {
                    showRtlMenu.toggle()
                }
                .frame(width: 96, height: 48)
                .background(Color.purple.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
                .accessibilityIdentifier("btn_rtl_menu")
            }

            if showRtlMenu {
                HStack {
                    Spacer()
                    VStack(alignment: .leading, spacing: 6) {
                        Button("خيار ١ — 选项一") {
                            tapCount += 1
                        }
                        .font(.callout)
                        .frame(width: 180, height: 46)
                        .background(Color.purple.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
                        .accessibilityIdentifier("menu_rtl_opt1")

                        Button("خيار ٢ — 选项二") {
                            tapCount += 1
                        }
                        .font(.callout)
                        .frame(width: 180, height: 46)
                        .background(Color.purple.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
                        .accessibilityIdentifier("menu_rtl_opt2")
                    }
                    .padding(6)
                    .background(Color.gray.opacity(0.15), in: RoundedRectangle(cornerRadius: 12))
                    .offset(x: mode == .fault ? 26 : 0)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("panel_rtl_menu")
                }
            }
        }
        .padding(.horizontal, 16)
        .environment(\.layoutDirection, .rightToLeft)
        .environment(\.dynamicTypeSize, .accessibility1)
    }
}
