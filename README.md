<div align="center">

<img src="frontend/final_poster.png" alt="KNOWSCAPE poster: The world is your textbook. A student's silhouette filled with science worlds rises from an open book." width="100%">

# KNOWSCAPE

### The world is your textbook.

**Don't just read the diagram. Grab it, launch it, break it.**

[![Live Demo](https://img.shields.io/badge/🚀_LIVE_DEMO-know--scape.vercel.app-ff5a1f?style=for-the-badge)](https://know-scape.vercel.app)

![Vertical](https://img.shields.io/badge/Vertical-Campus-7a1608?style=flat-square)
![Tests](https://img.shields.io/badge/tests-69_passing-brightgreen?style=flat-square)
![Coverage](https://img.shields.io/badge/line_coverage-99%25-brightgreen?style=flat-square)
![Node](https://img.shields.io/badge/node-%3E%3D18.17-339933?style=flat-square&logo=node.js&logoColor=white)
![API keys](https://img.shields.io/badge/API_keys-none_needed-blue?style=flat-square)

[Problem](#-problem-identified) · [Solution](#-proposed-solution) · [Logic](#-approach-and-logic) · [Architecture](#-architecture) · [Run it](#-run-it-locally) · [Limitations](#-assumptions-and-limitations)

</div>

---

## 🔥 Problem identified

**Chosen vertical: Campus (education).**

In a class of 40+ students, a teacher cannot easily see who is silently stuck, on which step, or why. Wrong ideas such as *"heavier things fall faster"* stay hidden until the test. Textbook figures are static, so students cannot experiment with them. A score tells you *who* struggled, not *where understanding broke*.

| 👩‍🏫 Ms. Rao, physics teacher | 🧑‍🎓 Aarav, class 11 student |
|---|---|
| Needs to know, mid-lesson, which concept is blocking the class and what to assign next. | Needs to experiment instead of memorising, and to know what to practise and when. |

*(Illustrative personas.)*

## 💡 Proposed solution

| Module | What it does |
|---|---|
| 🌍 **Atlas** | A library of interactive science worlds to explore. |
| 🧪 **Labs** | Orbit, projectile, pendulum, binary search and chemistry experiments. |
| ⚒️ **Figure Forge** | The journey from a textbook figure to a playable lab. |
| 💓 **Class Pulse** | A heatmap of where a class is stuck, by concept and lesson step. |
| 🧠 **Adaptive API** | Mastery tracking, root-cause detection, retest scheduling, grouping and alerts. |

Every lab is designed around one learning loop:

```mermaid
flowchart LR
    A[Predict] --> B[Run] --> C[Change] --> D[Explain] --> E[Transfer] --> F[Retest]
    F -. spaced repetition .-> A
```

## 🚦 What works today

| Part | Status |
|---|---|
| Web experience (`frontend/`) | ✅ Deployed. Labs run in the browser. |
| Backend API (`backend/`) | ✅ Implemented and tested. Runs locally. |
| Frontend ↔ backend connection | 🚧 Not wired yet. The pages do not call the API. |
| Class Pulse page | 🚧 Shows simulated demo data. |
| Figure Forge page | 🚧 Guided demo of the pipeline. |
| Figure upload in the lab page | 🚧 Matches by file name (`Fig_05` opens the chemistry lab). Image analysis lives in the API. |

## 🧠 Approach and logic

The backend makes explainable decisions with classical algorithms:

| Question | How it is answered |
|---|---|
| Is a student stuck? | Stuck on a (concept, step) cell until they succeed there. Repeats never inflate the heatmap. |
| How well do they know it? | **Bayesian Knowledge Tracing** updates P(mastered) on each signal. Mastered at 95%. |
| What next? | Take the weakest concept, then walk the **prerequisite graph**. A foundation below 50% comes first. |
| When to retest? | **SM-2 spaced repetition**. A wrong retest is due immediately. |
| Is the explanation right? | **TF-IDF cosine similarity** returns *correct*, *misconception* or *unclear*. |
| Does the class need help now? | An **EWMA z-score detector** flags spikes of stuck students. |
| Who should work together? | **k-means**, with k chosen by silhouette score. |
| What does a figure show? | Caption analysis plus classical computer vision, ranked by confidence, for teacher review. |
| What is the correct answer? | Physics and chemistry engines: RK4 orbits, pendulum period, drag fall, equation balancing, pH solver. |

## 🏗 Architecture

```mermaid
flowchart TB
    subgraph Web["frontend/ (Vercel)"]
        L[Landing] --- AT[Atlas] --- LB[Labs] --- FF[Figure Forge] --- CP[Class Pulse]
    end
    subgraph API["backend/ (Node + Express)"]
        R[Routes + validation + auth] --> D[Domain engines]
        R --> S[(Atomic JSON store)]
        R --> E[Server-Sent Events]
    end
    Web -. planned integration .-> API
```

```text
.
├── frontend/          # HTML, CSS, JavaScript
├── backend/
│   ├── src/domain/    # learning, physics, chemistry and vision logic
│   ├── src/routes/    # REST API
│   ├── src/lib/       # auth, validation, rate limiting
│   ├── tests/         # unit, integration, property and fuzz tests
│   └── docs/          # architecture and security notes
└── .github/workflows/ # CI and CodeQL
```

## 🛠 Technology stack

| Layer | Tools |
|---|---|
| Frontend | HTML, CSS, vanilla JavaScript |
| Backend | Node.js, Express, Helmet, CORS, compression |
| Image decoding | pngjs, jpeg-js |
| Realtime and storage | Server-Sent Events, JSON file store |
| Quality | Node test runner, ESLint, GitHub Actions, CodeQL |

No external AI service, API key or database server is required. Tools credited on the poster are not services the running app calls.

## ⚡ Run it locally

**Frontend**
```bash
npx serve frontend
```

**Backend**
```bash
cd backend
cp .env.example .env   # leave TEACHER_PASSWORD empty to get one printed
npm install
npm run dev            # http://localhost:4000, docs at /api/docs
```

**Try the live class simulation** (with the API running)
```bash
npm run demo
```

Deployment notes for the API: [`backend/DEPLOY.md`](backend/DEPLOY.md).

## 🎮 How it works: features and 90-second tour

1. Open the [live demo](https://know-scape.vercel.app).
2. Pick a lab, make a prediction, then change the rules.
3. Browse the **Atlas**.
4. Watch **Figure Forge** turn a figure into a spec.
5. Open **Class Pulse** to see the teacher's view (demo data).

## ✅ Testing

```bash
cd backend && npm test && npm run test:coverage && npm run lint
```

- **69 tests passing**, about **99% line coverage** of the backend.
- Seeded fuzz tests send hostile input to the API.
- Property-based tests verify randomly generated chemical equations.
- Numerical checks cover known physics and chemistry results.

## 🔒 Security and responsible AI

- Secrets come from environment variables; `.env` is git-ignored.
- scrypt password hashing, JWT auth, login lockout and rate limiting.
- Input validation, body-size limits and upload checks by file content.
- Students join with a first name only.
- Analysis reports confidence and evidence, and a teacher has the final say.

Details: [`backend/docs/SECURITY.md`](backend/docs/SECURITY.md).

## 📌 Assumptions and limitations

- The frontend and backend are not yet connected (see [What works today](#-what-works-today)).
- Image analysis is classical computer vision, **not a trained neural network**.
- Explanation matching covers a small curated set of concepts, in English.
- The JSON store suits one instance; scaling needs a database.
- Mastery parameters are standard defaults, not fitted to real students.

## 🗺 Roadmap

- [ ] Connect the labs and Class Pulse to the API
- [ ] Send Figure Forge uploads to the analysis endpoint
- [ ] Deploy the API publicly
- [ ] Accessibility pass: keyboard, contrast, screen readers
- [ ] Frontend tests

---

<div align="center">

**KNOWSCAPE**: because understanding should be something you can *touch*.

[**Launch the experience →**](https://know-scape.vercel.app)

</div>
