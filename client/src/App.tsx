const rows = [
  { row: 1, name: "Ada", email: "ada@example.com", status: "Valid" },
  { row: 2, name: "Broken", email: "not-an-email", status: "Invalid email" },
  { row: 3, name: "Grace", email: "grace@example.com", status: "Valid" }
];

export default function App() {
  return (
    <main>
      <header>
        <h1>Bulk Import Review</h1>
        <p>Upload, map columns, validate rows, approve, commit, rollback.</p>
      </header>
      <section className="steps">
        {["Uploaded", "Mapped", "Validated", "Approved", "Committed"].map((step) => <strong key={step}>{step}</strong>)}
      </section>
      <section className="rows">
        {rows.map((row) => (
          <article key={row.row} className={row.status === "Valid" ? "valid" : "invalid"}>
            <span>#{row.row}</span>
            <strong>{row.name}</strong>
            <span>{row.email}</span>
            <em>{row.status}</em>
          </article>
        ))}
      </section>
    </main>
  );
}
