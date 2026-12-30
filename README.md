# One container

A button that starts one container on [Railway](https://railway.com), and another that stops it. When something goes wrong,
the page says what happened and whether it is safe to press again.

It runs against Railway, and against a simulation that can lose answers, crash and go offline.

<img src="docs/checking.png" width="536" alt="The page after a start whose answer was lost. It says Checking, tells the user not to start again yet, and keeps Start locked while Stop stays available.">

## Try it

Node 22.18 or later. No account needed.

```bash
npm install
npm run build
npm start        # http://localhost:3000, password: demo
```

Press "Deliver the next start 8 s late", then Start. The answer is lost, the page locks Start and says why, and finds the
container by itself a few seconds later.

## The problem

You press Start. Railway creates the container, but the answer gets lost. Asking Railway what is running before trying again
sounds safe, and is not: the first request may still be on its way, and arrive after you looked.

```mermaid
flowchart LR
    U[Start or Stop] -- writes down --> W[(Wish)]
    W --> C{Check}
    R[Railway] -- what is really there --> C
    C -- deploy or remove --> R
```

**A click never talks to Railway.** It only writes down what the user wants. A check, one at a time, compares the wish with
what is there and does what is missing. So a second click changes nothing, and a check can be repeated at any time.

**Before a start is sent, the app writes down that its outcome is unknown.** A timeout or a crash cannot hide it. For one
minute Start stays locked, while the app looks for a deployment that was not there before. After that the user may try again.
If the first one still turns up, the extra one is removed.

**Only a clear "no" counts as a refusal.** After a timeout or a server error the work may have been done.

**Nothing starts by itself.** After a failure or a crash the user decides. One press leads to one container at most.

The decision is a pure function in [`src/decide.ts`](src/decide.ts). Start reading there.

## How it is tested

- [`test/random.test.ts`](test/random.test.ts) plays thousands of random histories of clicks, lost answers, late requests,
  outages and restarts. There are never more containers than presses of Start, a second one never survives a check, and Stop
  wins if it was last. CI plays 50,000.
- The Railway client is tested against a real HTTP server that refuses, breaks and stays silent.

## Safety

The Railway token stays on the server. The page needs a password, wrong ones are limited, and the app refuses to control its
own service.

## Run it on Railway

Create two services in one project: this app, and the one to switch on and off. Give this app a volume mounted at `/data`
and the variables in [`.env.example`](.env.example). Use a project token, which only reaches one environment.

## Seen on the real Railway

One session on 28 December 2026, with an `nginx:alpine` service on the trial plan:

- A project token is enough to list, deploy and remove.
- A double click on Start led to one deployment. It ran 16 seconds later.
- After Stop, Railway showed `REMOVING`, then `REMOVED`.
- The app was restarted while the container was being created. It came back, recognised the deployment and started no other.
- A deployment that this app had not started appeared, probably from a change in the dashboard. The last wish was Off, so the
  app removed it.

It also showed three mistakes, fixed since. The page said Off while Railway was still removing the container. It blamed the
connection when Railway had rejected the token. And it said "no answer" in the first second of a normal start.

## Still to be checked

- How long a new deployment can take to appear in the list. The minute is a guess.
- Railway [overlaps deployments](https://docs.railway.com/deployments/reference) of a service for a moment when one replaces
  the other. In that moment two containers run.
- That `deploymentStop` leaves the status at `SUCCESS`, as a
  [support answer](https://station.railway.com/questions/explicit-deploymentstop-under-always-re-afffa8de) says. This app
  uses `deploymentRemove` instead.

## Left out

One password instead of users, one container instead of several, and asking every few seconds instead of a live connection.
Next would come live logs, a time after which the container stops by itself, and permissions for each user.

## How AI was used

Built with an AI assistant, under the direction of the repository owner.

## License

[MIT](LICENSE)
