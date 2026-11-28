import { ImageResponse } from "next/og";

// The preview card shown when the link is shared on WhatsApp, X, Telegram, etc.
export const alt = "Campus Tasks: small campus jobs with guaranteed pay, held in escrow on Solana";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const STEPS = ["Post & lock", "A student takes it", "They show proof", "Approve or dispute"];

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "#0b0c0e",
          color: "#eeeae2",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <div
            style={{
              width: 112,
              height: 112,
              borderRadius: 28,
              background: "#f3c443",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="72" height="72" viewBox="0 0 64 64">
              <path
                d="M32 6l7.6 16.2 17.4 2.1-12.8 12 3.4 17.3L32 45l-15.6 8.6 3.4-17.3-12.8-12 17.4-2.1z"
                fill="#0b0c0e"
              />
            </svg>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 76, fontWeight: 700, letterSpacing: -2 }}>Campus Tasks</div>
            <div style={{ fontSize: 36, color: "#8f8a80" }}>Small jobs. Guaranteed pay.</div>
          </div>
        </div>

        <div style={{ display: "flex", fontSize: 40, lineHeight: 1.3, maxWidth: 980 }}>
          Post a campus job. Your payment is locked on Solana until the work is done. Not done? A moderator decides.
        </div>

        <div style={{ display: "flex", gap: 16 }}>
          {STEPS.map((s, i) => (
            <div
              key={s}
              style={{
                display: "flex",
                gap: 10,
                padding: "14px 22px",
                borderRadius: 999,
                border: "2px solid #2a2e35",
                background: "#15171b",
                fontSize: 26,
              }}
            >
              <span style={{ color: "#2ebd7a", fontWeight: 700 }}>{i + 1}</span>
              <span>{s}</span>
            </div>
          ))}
        </div>
      </div>
    ),
    size,
  );
}
