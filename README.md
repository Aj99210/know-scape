<div align="center">

![KNOWSCAPE: the world is your textbook](frontend/final_poster.png)

# 🌌 KNOWSCAPE

### Every textbook diagram is frozen. We break the ice.

**A campus learning universe where figures become worlds, and confusion becomes something a teacher can see.**

[![Enter KNOWSCAPE](https://img.shields.io/badge/🚀_ENTER_KNOWSCAPE-know--scape.vercel.app-ff4b1f?style=for-the-badge)](https://know-scape.vercel.app)
![Vertical](https://img.shields.io/badge/Vertical-Campus-7a1608?style=for-the-badge)
![Tests](https://img.shields.io/badge/Engine_Tests-69_passing-16a34a?style=for-the-badge)

**👉 [Step through the arch](https://know-scape.vercel.app) 👈**

</div>

---

## 🎬 Cold open: the problem identified

**A teacher asks, "Everyone got it?" Forty heads nod.**

Some of those nods are lies. One student thinks heavier things fall faster. Another is lost at step two and too shy to say so. The truth arrives weeks later, in red ink, when it is too late to help.

> **KNOWSCAPE asks a different question:** what if students could *touch* the idea, and teachers could *see* exactly where it breaks?

**Target audience:** students who want to experiment instead of memorise, and teachers who need to see who is stuck.

## 🌠 The proposed solution: one universe

| World | The moment it creates |
|---|---|
| 🏛️ [**The Arch**](https://know-scape.vercel.app) | A cinematic, scroll-driven journey from a flat page into a living world. |
| 🧪 [**The Labs**](https://know-scape.vercel.app/labs.html) | Launch an orbit. Fire a projectile. Swing a pendulum. Hunt with binary search. Run a reaction. |
| 🗺️ [**Atlas**](https://know-scape.vercel.app/atlas.html) | A map of worlds waiting to be explored. |
| ⚒️ [**Figure Forge**](https://know-scape.vercel.app/figure-forge.html) | Watch a textbook figure being forged into a lab. |
| 💓 [**Class Pulse**](https://know-scape.vercel.app/class-pulse.html) | The teacher's heatmap: which concept, which step, how many stuck. |

## 🔁 Approach and logic: the learning loop

```mermaid
flowchart LR
    A["🔮 PREDICT"] --> B["▶️ RUN"] --> C["🎛️ CHANGE"] --> D["🗣️ EXPLAIN"] --> E["🚀 TRANSFER"] --> F["🧠 RETEST"]
    F -. "memory fades, we return" .-> A
    style A fill:#ff4b1f,color:#fff,stroke:#ff4b1f
    style F fill:#16a34a,color:#fff,stroke:#16a34a
```

**Guess first. Be surprised. Then you remember why.**

## 🧠 The brain: our learning engine

A purpose-built API with explainable decision-making. No black box and no API key.

| The question | The answer |
|---|---|
| 🎯 **Does this student really know it?** | **Bayesian Knowledge Tracing** updates the probability of mastery with every signal. |
| 🌳 **Why are they stuck?** | A **prerequisite graph** traces the problem down to the shaky foundation. |
| ⏳ **When will they forget?** | **SM-2 spaced repetition** schedules the retest. |
| 💬 **Is it a misconception?** | **TF-IDF similarity** returns *correct*, *misconception* or an honest *unclear*. |
| 🚨 **Is the class suddenly lost?** | An **EWMA anomaly detector** raises a live alert. |
| 🤝 **Who should work together?** | **k-means clustering** groups students with similar needs. |
| 🖼️ **What is in this figure?** | Caption analysis and computer vision rank the likely labs for a teacher to approve. |
| ⚖️ **What is actually true?** | Real engines: **RK4 orbits**, pendulum periods, drag, **equation balancing** and pH. |

```mermaid
flowchart LR
    S["🧑‍🎓 Student signal"] --> M["🎯 Mastery"]
    M --> R["🌳 Root cause"]
    R --> N["🧭 Next best lab"]
    S --> P["💓 Class pulse"]
    P --> AL["🚨 Alert"]
    AL --> T["👩‍🏫 Teacher acts"]
    style T fill:#16a34a,color:#fff,stroke:#16a34a
```

## 🛡️ Built like it matters

- 🧪 **69 passing tests**, about **99% line coverage** of the engine, including fuzz and property-based tests.
- 🔐 **scrypt** password hashing, JWT auth, login lockout, rate limiting and strict input validation.
- 🕶️ **Privacy first:** students join with a first name only.
- 👩‍🏫 **Teacher in command:** analysis shows its confidence, and a human approves.

## 🧱 Tech stack

| Layer | Tools |
|---|---|
| **Experience** | HTML, CSS, JavaScript, Three.js, GSAP + ScrollTrigger, Lenis, Chart.js |
| **Engine** | Node.js, Express, Helmet, Server-Sent Events, JSON store |
| **Quality** | Node test runner, ESLint, GitHub Actions, CodeQL |
| **Hosting** | Vercel (web experience) |

## ⚙️ Working methodology: how it works

**Students** enter a world, predict, experiment and explain. **The engine** turns those signals into mastery, root causes and retests. **Teachers** read the pulse and assign the lab that fixes the gap.

That is the full design. In this version the web experience and the engine run separately: Class Pulse shows demo data, Figure Forge is a guided demonstration, and lab-page uploads are matched by file name.

## 📌 Assumptions

- Learners have a modern browser, and a teacher guides the class.
- Figure analysis is classical computer vision, not a trained neural network.
- Explanation matching covers a curated set of concepts in English.
- Learning parameters are standard defaults, not yet fitted to real students.

---

<div align="center">

## Don't memorise the universe. Play with it.

**KNOWSCAPE · The world is *your* textbook.**

[![Begin](https://img.shields.io/badge/✨_BEGIN_THE_JOURNEY-ff4b1f?style=for-the-badge)](https://know-scape.vercel.app)

*Directed by **Ajay Kumar***

</div>
