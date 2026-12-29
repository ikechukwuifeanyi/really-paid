# 15. An installer that asks, in the folder

Status: Accepted. 24 December 2026. It adds to [the template](../operations.md#start-a-copy), and changes nothing in how a copy runs.

## Context

Starting a copy took one command, but the owner had to know which one, have Docker running, read a port error, and carry a 24-letter code from a terminal to a browser. Many owners have never opened a terminal. Every place where they stop is a copy that never starts.

## Options

- **One line that downloads and runs itself,** `curl … | bash`. The shortest, and the usual one. It asks people to run what they haven't seen, [a cut-off download can run half of it](https://sysdig.com/blog/friends-dont-let-friends-curl-bash).
- **A program to double-click.** The friendliest. On a Mac it is [blocked when it comes from the internet](https://scriptingosx.com/2022/04/launching-scripts-2-launching-scripts-from-finder/) unless a paid developer account has signed it, and there would be one to build and keep safe for each system.
- **Set-up pages alone.** They need a running copy, and most people are lost before that.
- **A script in the folder that asks,** and hands over to pages in the browser.

## Decision

`bash install`, a file in the project's folder, in four steps: check this computer, ask what the owner would like, set it up, open it.

- **It checks before it changes.** Docker, disk, memory, ports and the web name. Each failure is said in plain words, with what to do.
- **It installs nothing else.** It says where Docker comes from, and on a Mac it offers to open one that sleeps.
- **Enter alone is the harmless answer:** a made-up shop.
- **It can always be run again.** It finds the copy that is there and never touches its settings by itself.
- **It holds no power of its own.** `deploy/start` and `deploy/demo` do the work, so everything can be done without it.
- **All of it is in functions,** so a file that was cut off does nothing.
- **The setup code travels in the link, after a "#".** Browsers never send that part. The page keeps it in the form and takes it out of the address.

The browser goes on: become the owner, see what works and what to keep safe, then the guide on the first screen.

## Consequences

The project must be downloaded first, with Git, and typed into a terminal once. On Windows that is the terminal of WSL. The words in the script are one more thing to keep true. When there is a published release, a line that downloads a checked version can be added on top, with a signature.

## How we will know

`tests/install.test.ts` answers its questions, also wrongly, and breaks things around it. `scripts/smoke-install` goes from the first question to the first owner on a real copy. Requirement R17 is met when an owner does it from the guide alone.
