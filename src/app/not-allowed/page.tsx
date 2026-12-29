import Link from "next/link";
import { Logo } from "../ui/brand.tsx";
import { Lost } from "../ui/drawings.tsx";

export const metadata = { title: "Not allowed · Really Paid" };

export default function Page() {
  return (
    <main className="alone">
      <Logo />
      <Lost />
      <h1>You can't open this</h1>
      <p>Only an owner can. Ask an owner to do it for you, or to make you an owner.</p>
      <Link className="button" href="/">
        Go to Home
      </Link>
    </main>
  );
}
