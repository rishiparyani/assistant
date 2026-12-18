// The SwiftUI trial (decision 2026-12-18 "Try one SwiftUI screen"): one chat screen, made-up
// data, no server. It exists to feel how a native screen moves: a thinking bubble that turns
// into the answer, and a card that changes in place when it is tapped.
import SwiftUI
import UIKit

@main
struct TrialApp: App {
    var body: some Scene {
        WindowGroup { ChatScreen() }
    }
}

// MARK: - Look (the app's own colours, light and dark)

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xff) / 255,
            green: CGFloat((hex >> 8) & 0xff) / 255,
            blue: CGFloat(hex & 0xff) / 255,
            alpha: 1)
    }
}

extension Color {
    init(light: UInt32, dark: UInt32) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
    static let canvas = Color(light: 0xf1eff5, dark: 0x0c070f)
    static let cell = Color(light: 0xffffff, dark: 0x21162b)
    static let plum = Color(light: 0x6b2fa0, dark: 0xb47ee0)
    static let onPlum = Color(light: 0xffffff, dark: 0x1a0f22)
    static let good = Color(light: 0x0e8a6a, dark: 0x34c79f)
    static let soft = Color(light: 0xe9e4f0, dark: 0x2e2038)
}

let spring = Animation.spring(response: 0.42, dampingFraction: 0.78)

// MARK: - What is in the chat

enum Sender: Equatable {
    case me
    case bot(String)
    case person(String)
}

enum Kind: Equatable {
    case text(String)
    case thinking(String)
    case card
}

struct Message: Identifiable, Equatable {
    var id = UUID()
    var sender: Sender
    var kind: Kind
}

enum Answer: Equatable {
    case yes, no
}

struct Dinner: Equatable {
    var others = 2
    var total = 4
    var mine: Answer?
    var coming: Int { others + (mine == .yes ? 1 : 0) }
}

// MARK: - The screen

struct ChatScreen: View {
    @State private var messages: [Message] = [
        Message(sender: .person("Meera"), kind: .text("Are we still on for dinner this week?")),
        Message(sender: .person("Dev"), kind: .text("I think so. Planner will know.")),
    ]
    @State private var dinner = Dinner()
    @State private var draft = ""
    @State private var busy = false
    @State private var asked = 0
    /// A tap on the card still to be answered by the bot.
    @State private var owed = false
    @FocusState private var typing: Bool

    private var demo: Bool { ProcessInfo.processInfo.arguments.contains("-demo") }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 10) {
                        ForEach(messages) { message in
                            MessageRow(message: message, dinner: $dinner, answered: answered)
                                .id(message.id)
                                .transition(.asymmetric(
                                    insertion: .scale(scale: 0.8, anchor: message.sender == .me ? .bottomTrailing : .bottomLeading)
                                        .combined(with: .opacity),
                                    removal: .opacity))
                        }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 10)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: messages) { _, _ in
                    withAnimation(spring) { proxy.scrollTo("end", anchor: .bottom) }
                }
            }
            .background(Color.canvas)
            .safeAreaInset(edge: .bottom) { composer }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 1) {
                        Text("Flat 4B").font(.headline)
                        Text("4 people · 1 bot").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .tint(.plum)
        .task {
            // The CI run plays the screen by itself so its pictures show it in use.
            guard demo else { return }
            try? await Task.sleep(for: .milliseconds(800))
            send("When's dinner?")
            guard ProcessInfo.processInfo.arguments.contains("-demoTap") else { return }
            try? await Task.sleep(for: .milliseconds(5200))
            withAnimation(spring) { dinner.mine = .yes }
            answered(.yes)
        }
    }

    private var composer: some View {
        VStack(spacing: 8) {
            if !busy && draft.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(asked == 0 ? ["When's dinner?", "Who's coming?"] : ["Who's missing?", "Move it to Friday"], id: \.self) { chip in
                            // The whole 44-point-high area takes the tap; the pill drawn inside it is smaller.
                            Button { send(chip) } label: {
                                Text(chip)
                                    .font(.subheadline.weight(.medium))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 7)
                                    .background(Color.soft, in: Capsule())
                                    .frame(minHeight: 44)
                                    .contentShape(Rectangle())
                            }
                            .foregroundStyle(.primary)
                        }
                    }
                    .padding(.horizontal, 14)
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Message Flat 4B", text: $draft, axis: .vertical)
                    .lineLimit(1...4)
                    .focused($typing)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .background(Color.cell, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                Button {
                    send(draft)
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 34))
                        .symbolRenderingMode(.hierarchical)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                .accessibilityLabel("Send")
            }
            .padding(.horizontal, 14)
        }
        .padding(.vertical, 8)
        .background(.bar)
        .animation(spring, value: busy)
        .animation(spring, value: draft.isEmpty)
    }

    // MARK: The made-up bot

    private func send(_ text: String) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, !busy else { return }
        draft = ""
        busy = true
        let first = asked == 0
        asked += 1
        withAnimation(spring) { messages.append(Message(sender: .me, kind: .text(words))) }
        Task { @MainActor in
            let id = await think(as: "Planner", steps: first ? ["Thinking", "Checking the calendar"] : ["Thinking"])
            change(id, to: .text(first
                ? "Thursday at 7 pm, at Asha's place. Two of you have said yes so far."
                : "This is a trial screen, so Thursday's dinner is all I know about."))
            if first {
                try? await Task.sleep(for: .milliseconds(380))
                withAnimation(spring) { messages.append(Message(sender: .bot("Planner"), kind: .card)) }
            }
            await acknowledge()
            busy = false
        }
    }

    /// After a tap on the card: the card has already changed in place; the bot says a word about
    /// the card as it stands when the word is ready, so quick changes of mind never leave a
    /// word that disagrees with the card. A tap during another answer waits its turn.
    private func answered(_ answer: Answer?) {
        owed = answer != nil
        guard owed, !busy else { return }
        busy = true
        Task { @MainActor in
            await acknowledge()
            busy = false
        }
    }

    private func acknowledge() async {
        while owed {
            owed = false
            let id = await think(as: "Planner", steps: ["Noting it"])
            if owed { withAnimation(spring) { messages.removeAll { $0.id == id } }; continue }
            switch dinner.mine {
            case .yes: change(id, to: .text("Got it, that's \(dinner.coming) of \(dinner.total). I'll ask Meera again tomorrow."))
            case .no: change(id, to: .text("No problem. I've told the others you can't make it."))
            case nil: withAnimation(spring) { messages.removeAll { $0.id == id } }
            }
        }
    }

    /// A thinking bubble that shows each step in turn. The same bubble becomes the answer.
    private func think(as name: String, steps: [String]) async -> UUID {
        try? await Task.sleep(for: .milliseconds(450))
        let message = Message(sender: .bot(name), kind: .thinking(steps[0]))
        withAnimation(spring) { messages.append(message) }
        for step in steps.dropFirst() {
            try? await Task.sleep(for: .milliseconds(1100))
            change(message.id, to: .thinking(step))
        }
        try? await Task.sleep(for: .milliseconds(1200))
        return message.id
    }

    private func change(_ id: UUID, to kind: Kind) {
        guard let at = messages.firstIndex(where: { $0.id == id }) else { return }
        withAnimation(spring) { messages[at].kind = kind }
    }
}

// MARK: - One message

struct MessageRow: View {
    let message: Message
    @Binding var dinner: Dinner
    let answered: (Answer?) -> Void

    private var mine: Bool { message.sender == .me }

    private var name: String? {
        switch message.sender {
        case .me: return nil
        case .bot(let name): return name + " · bot"
        case .person(let name): return name
        }
    }

    var body: some View {
        HStack {
            if mine { Spacer(minLength: 48) }
            VStack(alignment: .leading, spacing: 4) {
                if let name {
                    Text(name)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(message.sender == .person(name) ? Color.secondary : Color.plum)
                        .padding(.leading, 6)
                }
                switch message.kind {
                case .card:
                    DinnerCard(dinner: $dinner, answered: answered)
                case .text, .thinking:
                    bubble
                }
            }
            if !mine { Spacer(minLength: 48) }
        }
    }

    /// One bubble for both states, so it changes shape instead of being swapped for another.
    private var bubble: some View {
        Group {
            switch message.kind {
            case .thinking(let step):
                HStack(spacing: 8) {
                    Dots()
                    Text(step)
                        .foregroundStyle(.secondary)
                        .id(step)
                        .transition(.blurReplace)
                }
                .transition(.blurReplace)
            case .text(let words):
                Text(words)
                    .transition(.blurReplace)
            case .card:
                EmptyView()
            }
        }
        .padding(.horizontal, 13)
        .padding(.vertical, 9)
        .foregroundStyle(mine ? Color.onPlum : Color.primary)
        .background(mine ? Color.plum : Color.cell, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

struct Dots: View {
    @State private var on = false

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<3, id: \.self) { index in
                Circle()
                    .fill(Color.plum)
                    .frame(width: 7, height: 7)
                    .scaleEffect(on ? 1 : 0.6)
                    .opacity(on ? 1 : 0.35)
                    .animation(.easeInOut(duration: 0.55).repeatForever().delay(Double(index) * 0.16), value: on)
            }
        }
        .onAppear { on = true }
        .accessibilityHidden(true)
    }
}

// MARK: - The card (hand-built for the trial; the real one would come from the card format)

struct DinnerCard: View {
    @Binding var dinner: Dinner
    let answered: (Answer?) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Dinner · Thursday 7 pm").font(.headline)
            line("Where", "Asha's place")
            HStack {
                Text("Coming").foregroundStyle(.secondary)
                Spacer()
                Text("\(dinner.coming) of \(dinner.total)")
                    .fontWeight(.semibold)
                    .monospacedDigit()
                    .contentTransition(.numericText())
            }
            GeometryReader { space in
                Capsule().fill(Color.soft)
                    .overlay(alignment: .leading) {
                        Capsule().fill(Color.good)
                            .frame(width: space.size.width * CGFloat(dinner.coming) / CGFloat(dinner.total))
                    }
            }
            .frame(height: 7)
            if let mine = dinner.mine {
                HStack {
                    Label(mine == .yes ? "You're in" : "You can't make it", systemImage: mine == .yes ? "checkmark.circle.fill" : "xmark.circle.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(mine == .yes ? Color.good : Color.secondary)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background((mine == .yes ? Color.good : Color.secondary).opacity(0.14), in: Capsule())
                    Spacer()
                    Button { set(nil) } label: {
                        Text("Change")
                            .font(.subheadline)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                }
                .transition(.blurReplace)
            } else {
                HStack(spacing: 8) {
                    Button { set(.yes) } label: {
                        Text("I'm in").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .background(Color.plum, in: Capsule())
                    .foregroundStyle(Color.onPlum)
                    Button { set(.no) } label: {
                        Text("Can't").fontWeight(.medium).padding(.horizontal, 18).frame(minHeight: 44)
                    }
                    .background(Color.soft, in: Capsule())
                    .foregroundStyle(.primary)
                }
                .transition(.blurReplace)
            }
        }
        .padding(14)
        .frame(maxWidth: 320, alignment: .leading)
        .background(Color.cell, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .sensoryFeedback(.success, trigger: dinner.mine)
    }

    private func line(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label).foregroundStyle(.secondary)
            Spacer()
            Text(value).fontWeight(.semibold)
        }
    }

    private func set(_ answer: Answer?) {
        withAnimation(spring) { dinner.mine = answer }
        answered(answer)
    }
}
