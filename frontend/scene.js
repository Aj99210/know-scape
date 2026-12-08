/* KNOWSCAPE scene data. The owner-only editor will write this file.
   Story beats follow subtitle rules: max ~42 characters per line, ~15 characters per second. */
window.KS={
  steps:30,            // stairs leading to the arch
  pairs:9,             // avenue arches on each side
  orbit:{r0:6,GM:60,v:.85},   // orbit lab: start radius, gravity strength, launch speed (x circular)
  caps:[               // [scroll position, chapter label, title, sub line]
    [.17,"I · The problem","Every textbook diagram is frozen.","You can read it. You cannot touch it."],
    [.33,"II · The idea","What if you could break it?","Pull on it. Push it. See what happens."],
    [.50,"III · The magic","Show KNOWSCAPE a figure.","AI reads it and builds the world inside."],
    [.67,"IV · Your turn","Step through. It is yours now.","Grab, launch, change the rules."]
  ]
};