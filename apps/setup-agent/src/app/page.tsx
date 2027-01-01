import Link from 'next/link';

export default function Page() {
  return (
    <main>
      <h1>PrivaticAI setup agent</h1>
      <p>Sets up PrivaticEye on this computer. A person approves each step.</p>
      <div className="actions">
        <Link
          className="button"
          href="/customer"
        >
          Customer setup
        </Link>
        <Link
          className="button"
          href="/consultant"
        >
          Consultant review
        </Link>
      </div>
    </main>
  );
}
