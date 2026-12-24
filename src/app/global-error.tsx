"use client";

/** For when even the root layout fails. It can't count on our styles being there, so it brings its own. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : null;
  return (
    <html lang="en">
      <body>
        <title>Something broke · NoElons</title>
        <style>{`
          :root { color-scheme: light dark; }
          body { margin: 0; min-height: 100dvh; display: grid; place-items: center; font-family: system-ui, sans-serif; background: light-dark(#fbf8f4, #0f0e13); color: light-dark(#18141d, #f4f0ea); }
          main { padding: 24px; text-align: center; }
          h1 { margin: 0 0 8px; font-size: 26px; font-weight: 800; letter-spacing: -0.02em; }
          p { margin: 0 0 20px; line-height: 1.5; }
          button { font: inherit; font-weight: 700; padding: 10px 20px; border: 0; border-radius: 999px; background: #d4381b; color: #fff; cursor: pointer; }
        `}</style>
        <main>
          <h1>Something broke</h1>
          <p>That one&apos;s on us. Please try again in a minute.</p>
          <button type="button" onClick={() => retry()}>
            Try again
          </button>
          {digest ? <p style={{ marginTop: 20, fontFamily: "monospace", fontSize: 12, opacity: 0.7 }}>{digest}</p> : null}
        </main>
      </body>
    </html>
  );
}
