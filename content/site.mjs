// Everything the site says, in one place. build.mjs turns this into pages.
// Text here is plain text: the build escapes it, so write "&" and quotes as is.

export const site = {
  url: 'https://eastfra.com',
  name: 'William Fan',
  hello: 'I am William.',
  github: 'https://github.com/WestphalianFresco',
  linkedin: 'https://www.linkedin.com/in/willfanxl',
  // Set to true if the ground colour in styles.css becomes a dark one.
  darkGround: false,
  // The home page under the greeting, top to bottom. The first four are tiles
  // (tiles next to each other in this list share a row); the rest are the
  // project groups below, by their key.
  home: ['github', 'listening', 'working', 'blog', 'personal', 'hackathon'],
  // The words on the "Currently working on" tile. Edit it by hand.
  now: 'Rebuilding this site, auditing llm-speedometer and learning non-relational databases.',
  // The piece on the song tile whenever there is no live answer from Last.fm
  // (see src/worker.js). Edit it by hand. The tile links to a YouTube Music
  // search for the piece; add url: 'https://…' here to send it somewhere else.
  listening: { title: 'Piano Concerto No. 2 in C minor', artist: 'Sergei Rachmaninoff' },
}

// Project groups, in the order they appear: [key, heading].
export const groups = [['personal', 'Personal projects'], ['hackathon', 'Hackathons']]

// Projects in the order they should appear inside their group.
// kind: optional, replaces "Started" in the small line under the name.
// rows: [label, text]. The row labelled "The catch" is set bold.
// The picture on a card is the logo at public/logos/<slug>.svg (silver outline, made for the dark blue ground).
// The figure is the screenshot on the project page.
// The "Built with" row is a comma-separated list: each item becomes a highlighted tag.
export const projects = [
  {
    slug: 'gainz',
    name: 'Gainz',
    group: 'personal',
    question: 'Fitness plus nutrition, all in one',
    started: '2026-10',
    kind: 'Team project',
    what: 'An iPhone app that keeps workouts and meals on one calorie budget.',
    figure: {
      base: 'gainz', widths: [800, 1600], width: 1600, height: 1000,
      alt: 'Three screens of the Gainz app. Home shows 840 calories left today, with 280 added back from exercise. Record lists meals and workouts in one timeline. A scanned salmon rice bowl is split into four foods adding up to 635 calories.',
      caption: 'Home, the day’s record and a scanned meal. Example data.',
    },
    rows: [
      ['You give it', 'A meal photo, a typed or spoken line, a workout or a hike.'],
      ['You get', 'One number for the day: calories eaten, with exercise added back.'],
      ['My part', 'The Figma prototype and the iPhone app.'],
      ['The catch', 'A prototype: not on the App Store, and accounts are saved on the phone only.'],
      ['Built with', 'SwiftUI, Swift Charts, MapKit, Claude API'],
    ],
    links: [],
  },
  {
    slug: 'bid-estimator',
    name: 'bid-estimator',
    group: 'personal',
    question: 'Roughly what will this job cost?',
    started: '2026-08',
    what: 'Rough cost estimates for home renovation contractors.',
    figure: {
      base: 'bid-estimator', widths: [800, 1600], width: 1600, height: 1081,
      alt: 'A preliminary bid proposal: recommended bid price $1,244,359, with an aggressive and a conservative price either side of it.',
      caption: 'Offline preview with fixture data, not a real bid.',
    },
    rows: [
      ['You give it', 'A scope of work: pasted text, PDF or DOCX.'],
      ['You get', 'An estimate, a printable proposal and open questions.'],
      ['The catch', 'Good to about ±20–30%. Not a bid price.'],
      ['Built with', 'Next.js, TypeScript, Claude API, Zod, Vitest'],
    ],
    links: [['Code on GitHub', 'https://github.com/WestphalianFresco/bid-estimator']],
  },
  {
    slug: 'llm-speedometer',
    name: 'llm-speedometer',
    group: 'personal',
    question: 'How fast am I burning through tokens?',
    started: '2026-08',
    what: 'A desktop gauge cluster for LLM coding CLIs.',
    figure: {
      base: 'llm-speedometer', widths: [800, 1089], width: 1089, height: 882, bare: true,
      alt: 'A dark dashboard window with three dials: a fuel gauge at 60% for the five-hour quota, a tachometer reading 5.1k tokens per minute, and a fuel gauge at 93% for the week. Below them, a trip counter and an odometer.',
      caption: 'Drawn with a stand-in reading.',
    },
    rows: [
      ['You give it', 'Nothing. It reads what Claude Code and Codex write to disk.'],
      ['You get', 'Dials for token rate, remaining quota and lifetime tokens.'],
      ['The catch', 'Between official readings, the quota dials are projections.'],
      ['Built with', 'Tauri, Rust, JavaScript, Stream Deck SDK'],
    ],
    links: [['Code on GitHub', 'https://github.com/WestphalianFresco/llm-speedometer']],
  },
  {
    slug: 'daru-forecast',
    name: 'Daru Forecast',
    group: 'personal',
    question: 'When is a restaurant quiet?',
    started: '2026-11',
    kind: 'Private repository',
    what: 'A PyTorch study forecasting hourly dinner covers.',
    figure: {
      base: 'daru-forecast', widths: [800, 1600], width: 1600, height: 800,
      alt: "Chart: two weeks of simulated hourly covers, then next week's forecast against a seasonal naive baseline.",
      caption: 'Two weeks in, one week out.',
    },
    rows: [
      ['You give it', 'Two weeks of hourly covers.'],
      ['You get', "Next week's forecast, scored against two simple rules."],
      ['The catch', 'The restaurant is real. The numbers are simulated.'],
      ['Built with', 'Python, PyTorch, LSTM'],
    ],
    links: [],
  },
  {
    slug: 'seasonal-chinese-menu',
    name: 'Seasonal Chinese Menu',
    group: 'personal',
    question: 'What should I order this week?',
    started: '2026-11',
    kind: 'Private repository',
    what: 'A seasonal dish recommender for a simulated restaurant.',
    figure: {
      base: 'seasonal-menu', widths: [800, 1600], width: 1600, height: 1120,
      alt: "Bar chart: each dish's predicted share next week against its usual share. Hairy crab is far above its usual share, cold dishes are below.",
      caption: "Each dish's predicted share against its usual share.",
    },
    rows: [
      ['You give it', 'Eight weeks of order mix, plus the calendar.'],
      ['You get', "Next week's share for each dish, scored against two baselines."],
      ['The catch', 'The dishes and festival dates are real. The orders are generated.'],
      ['Built with', 'Python, PyTorch, LSTM'],
    ],
    links: [],
  },
  {
    slug: 'fasal-pulse',
    name: 'Fasal Pulse',
    group: 'hackathon',
    question: 'Is this worth interrupting a farmer for?',
    started: '2026-11',
    kind: 'Team project',
    what: 'A survey agent that decides when to ask farmers for feedback.',
    figure: {
      base: 'fasal-pulse', widths: [800, 1120], width: 1120, height: 996,
      alt: "The survey demo screen. On the left, the agent's steps: read the conversation, decide, recall the farmer's history, check the survey, schedule it. On the right, a phone showing the question the farmer receives.",
      caption: "The agent's steps on the left, the farmer's view on the right.",
    },
    rows: [
      ['You give it', 'FarmerChat insights from the hackathon data pack.'],
      ['You get', 'Survey or no survey, and up to three tap questions.'],
      ['My part', 'Decision logic, the UI, hosting and Terraform.'],
      ['The catch', 'The data is synthetic: every figure is about simulated farmers.'],
      ['Built with', 'Python, FastAPI, Streamlit, Amazon Bedrock, Terraform'],
    ],
    links: [['Code on GitHub', 'https://github.com/WestphalianFresco/mel-agent-repo']],
  },
  {
    slug: 'long-way-home',
    name: 'Long Way Home',
    group: 'hackathon',
    question: 'Can a whale still make it home?',
    started: '2026-10',
    kind: 'Technica',
    what: 'A whale migration strategy game.',
    figure: {
      base: 'long-way-home', widths: [800, 1440], width: 1440, height: 900,
      alt: "The game's title screen: Long Way Home, a whale migration strategy game, over a pod of gray whales drawn in points of blue light.",
      caption: 'The title screen.',
    },
    rows: [
      ['You give it', 'An era from the 1700s to 2100, and one of five species.'],
      ['You get', 'A migration to steer across a live 3D ocean.'],
      ['The catch', 'The population curve is a game value, not history.'],
      ['Built with', 'Godot 4, GDScript, GeoJSON'],
    ],
    links: [['Code on GitHub', 'https://github.com/WestphalianFresco/long-way-home-technica']],
  },
  {
    slug: 'success-metrics',
    name: 'Success Metrics',
    group: 'hackathon',
    question: 'What makes a student successful?',
    started: '2026-09',
    kind: 'hackUMBC',
    what: 'A data project on what moves student outcomes.',
    figure: {
      base: 'success-metrics', widths: [800, 1600], width: 1600, height: 1012,
      alt: "The site's opening scene: a crayon-style drawing of a student on a campus, a signpost pointing to internships, clubs and certifications, and a city skyline with a hiring sign.",
      caption: 'The opening scene of the public site.',
    },
    rows: [
      ['You give it', "The hackathon's student and alumni dataset."],
      ['You get', 'How major, internships and activities relate to salary and job search.'],
      ['The catch', 'The dataset is synthetic, and the answer changes with the goal.'],
      ['Built with', 'Python, pandas, Streamlit, statsmodels, Vercel'],
    ],
    links: [
      ['Open the live site', 'https://successmatrixdashboard.vercel.app'],
      ['Code on GitHub', 'https://github.com/WestphalianFresco/TSWhackUMBC'],
    ],
  },
]

// Short entries on the projects page that do not get a page of their own.
export const smaller = [
  {
    name: 'Terminal profile card',
    url: 'https://github.com/WestphalianFresco/WestphalianFresco',
    text: 'A GitHub profile drawn as a terminal, redrawn every day.',
  },
  {
    name: 'OpenClaw guide',
    url: 'https://github.com/WestphalianFresco/openclaw-guide',
    text: 'Running a self-hosted AI agent on AWS Lightsail, for non-coders.',
  },
]
