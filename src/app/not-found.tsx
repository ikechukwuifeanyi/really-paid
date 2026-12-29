import Link from "next/link";
import { Logo } from "./ui/brand.tsx";
import { Lost } from "./ui/drawings.tsx";

export const metadata = { title: "Not found · Really Paid" };

export default function NotFound() {
  return (
    <main className="alone">
      <Logo />
      <Lost />
      <h1>We can't find this page</h1>
      <p>The link may be wrong or old. Your records are safe.</p>
      <Link className="button" href="/">
        Go to Home
      </Link>
    </main>
  );
}
