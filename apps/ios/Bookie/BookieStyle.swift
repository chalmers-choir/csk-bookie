import SwiftUI

struct BookiePalette {
    let isDark: Bool
    var paper: Color {
        isDark
            ? Color(red: 0.08, green: 0.08, blue: 0.15) : Color(red: 0.98, green: 0.98, blue: 1)
    }
    var ink: Color {
        isDark
            ? Color(red: 0.95, green: 0.94, blue: 1) : Color(red: 0.13, green: 0.14, blue: 0.27)
    }
    var muted: Color {
        isDark
            ? Color(red: 0.74, green: 0.72, blue: 0.83)
            : Color(red: 0.35, green: 0.34, blue: 0.47)
    }
    var indigo: Color { Color(red: 0.23, green: 0.20, blue: 0.58) }
    var lavender: Color { Color(red: 0.85, green: 0.82, blue: 0.99) }
    var accent: Color { isDark ? lavender : indigo }
    var errorInk: Color {
        isDark
            ? Color(red: 1, green: 0.66, blue: 0.71) : Color(red: 0.64, green: 0.13, blue: 0.22)
    }
    var surface: Color { isDark ? .white.opacity(0.06) : .white }
    var border: Color { muted.opacity(0.55) }
}

struct StaffPassHeader: View {
    let palette: BookiePalette
    let title: Text
    let subtitle: Text

    init(
        palette: BookiePalette,
        title: Text = Text("CSK Bookie"),
        subtitle: Text = Text("Chalmers Sångkör")
    ) {
        self.palette = palette
        self.title = title
        self.subtitle = subtitle
    }

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                title
                    .font(.title2.weight(.bold))
                    .foregroundStyle(.white)
                subtitle
                    .font(.subheadline)
                    .foregroundStyle(palette.lavender)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 22)
            .padding(.vertical, 22)

            Image("BookieMark")
                .resizable()
                .scaledToFit()
                .frame(width: 36, height: 24)
                .padding(4)
                .background(palette.lavender, in: RoundedRectangle(cornerRadius: 6))
                .frame(width: 72)
                .frame(maxHeight: .infinity)
                .overlay(alignment: .leading) {
                    UnevenRoundedRectangle()
                        .strokeBorder(
                            palette.lavender.opacity(0.55),
                            style: StrokeStyle(lineWidth: 1, dash: [3, 4])
                        )
                        .frame(width: 1)
                }
                .overlay(alignment: .topLeading) {
                    Circle().fill(palette.paper).frame(width: 13, height: 13).offset(x: -6, y: -7)
                }
                .overlay(alignment: .bottomLeading) {
                    Circle().fill(palette.paper).frame(width: 13, height: 13).offset(x: -6, y: 7)
                }
                .accessibilityHidden(true)
        }
        .fixedSize(horizontal: false, vertical: true)
        .background(palette.indigo, in: RoundedRectangle(cornerRadius: 20))
        .clipShape(.rect(cornerRadius: 20))
        .accessibilityElement(children: .combine)
    }
}
