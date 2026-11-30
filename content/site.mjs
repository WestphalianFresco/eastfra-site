// Everything the site says, in one place. build.mjs turns this into pages.
// Text here is plain text: the build escapes it, so write "&" and quotes as is.

export const site = {
  url: 'https://eastfra.com',
  name: 'William Fan',
  github: 'https://github.com/WestphalianFresco',
  linkedin: 'https://www.linkedin.com/in/willfanxl',
  // Set to false if the ground colour in styles.css becomes a light one.
  darkGround: true,
}

export const intro = {
  hello: "Hi, I'm William.",
  lede: 'I build small tools that each answer one question, and say how far to trust the answer.',
  bio: 'I study information science and math. I came up through cybersecurity and now build AI agents, LLM tooling and small forecasting studies. I am looking for software engineering internships.',
}

// The "Now" block on the home page. Edit the text and the date by hand.
export const now = {
  updated: '2026-11-30',
  text: 'Rebuilding this site from a single page into something I can keep adding to. On llm-speedometer, working through an audit: a pane that closes, a hardened local bridge, and CI on Windows.',
}

// Projects in the order they should appear. `featured` ones show on the home page.
// rows: [label, text]. The row labelled "The catch" is drawn in the marking colour.
// figure.fit: "top" crops from the top, "middle" crops evenly, "whole" shows all of it.
export const projects = [
  {
    slug: 'bid-estimator',
    name: 'bid-estimator',
    question: 'Roughly what will this job cost?',
    started: '2026-08',
    kind: 'Personal project',
    featured: true,
    what: 'A rough-order-of-magnitude cost estimator for small contractors bidding on government construction work.',
    figure: {
      base: 'bid-estimator', widths: [800, 1600], width: 1600, height: 1081, fit: 'top',
      alt: 'A preliminary bid proposal: recommended bid price $1,244,359, with an aggressive and a conservative price either side of it.',
      caption: 'The proposal page in offline preview. The scope and wage table here are fixtures, so these numbers are not a real bid.',
    },
    rows: [
      ['You give it', 'A scope of work, pasted in or uploaded as a PDF or DOCX.'],
      ['You get', 'A conceptual estimate, a printable proposal, and the questions a bidder still has to ask.'],
      ['How', 'Claude turns the text into a schema-bound scope. Plain code prices it with Davis-Bacon wage rates and BLS price indices, then checks the total against comparable USAspending awards. Every dollar comes from that code, so the same input gives the same number.'],
      ['The catch', 'It is an AACE Class 4–5 estimate, good to about ±20–30%. It says whether a job is worth pursuing. It is not a bid price.'],
      ['Built with', 'Next.js, TypeScript, Claude API, Zod, Vitest'],
    ],
    links: [['Code on GitHub', 'https://github.com/WestphalianFresco/bid-estimator']],
  },
  {
    slug: 'llm-speedometer',
    name: 'llm-speedometer',
    question: 'How fast am I burning through tokens?',
    started: '2026-08',
    kind: 'Personal project',
    featured: true,
    what: 'A desktop gauge cluster for LLM coding CLIs.',
    figure: {
      base: 'llm-speedometer', widths: [800, 1089], width: 1089, height: 882, fit: 'whole', bare: true,
      alt: 'A dark dashboard window with three dials: a fuel gauge at 60% for the five-hour quota, a tachometer reading 5.1k tokens per minute, and a fuel gauge at 93% for the week. Below them, a trip counter and an odometer.',
      caption: "The app's own page, drawn here with a stand-in reading.",
    },
    rows: [
      ['You give it', 'Nothing. It reads what Claude Code and Codex already write to disk.'],
      ['You get', 'A car dashboard in a small always-on-top window: a tachometer for live output rate, two fuel gauges for remaining quota, and an odometer for lifetime and per-session tokens.'],
      ['How', 'A Rust backend under the system webview, which keeps the whole app to a few megabytes. No telemetry.'],
      ['The catch', 'Between official readings, the fuel gauges are projected forward from the last official figure. The dial says which one you are looking at.'],
      ['Built with', 'Tauri, Rust, JavaScript, Stream Deck SDK'],
    ],
    links: [['Code on GitHub', 'https://github.com/WestphalianFresco/llm-speedometer']],
  },
  {
    slug: 'fasal-pulse',
    name: 'Fasal Pulse',
    question: 'Is this worth interrupting a farmer for?',
    started: '2026-11',
    kind: 'Hackathon, team project',
    featured: true,
    what: 'A survey agent that decides when farmer feedback is worth asking for.',
    figure: {
      base: 'fasal-pulse', widths: [800, 1120], width: 1120, height: 996, fit: 'top',
      alt: "The survey demo screen. On the left, the agent's steps: read the conversation, decide, recall the farmer's history, check the survey, schedule it. On the right, a phone showing the question the farmer receives.",
      caption: "The survey demo: the agent's steps on the left, what the farmer sees on the right.",
    },
    rows: [
      ['You give it', 'FarmerChat insights from the Digital Green MEL hackathon pack.'],
      ['You get', 'Survey or no survey. If yes, one to three tap questions in Hindi and English, scheduled under a one-survey-per-week cap across app, web, WhatsApp, Telegram and voice.'],
      ['My part', 'The decision cascade and send-time policies, the Streamlit UI, hosting on Amazon ECS, and Terraform for the deployed stack.'],
      ['The catch', 'The pack is synthetic, so every figure is about simulated farmers.'],
      ['Built with', 'Python, FastAPI, Streamlit, Amazon Bedrock, Terraform'],
    ],
    links: [['Code on GitHub', 'https://github.com/WestphalianFresco/mel-agent-repo']],
  },
  {
    slug: 'long-way-home',
    name: 'Long Way Home',
    question: 'Can a whale still make it home?',
    started: '2026-10',
    kind: 'Technica hackathon',
    featured: true,
    what: 'A whale migration strategy game.',
    figure: {
      base: 'long-way-home', widths: [800, 1440], width: 1440, height: 900, fit: 'middle',
      alt: "The game's title screen: Long Way Home, a whale migration strategy game, over a pod of gray whales drawn in points of blue light.",
      caption: 'The title screen.',
    },
    rows: [
      ['You give it', 'An era, from the 1700s to a 2100 scenario, and one of five species.'],
      ['You get', 'A migration to steer across a live 3D ocean atlas, where the threats change with the era.'],
      ['How', 'Godot 4 with Natural Earth coastlines, a tested simulation, and saves that migrate between schema versions.'],
      ['The catch', 'The population curve is an illustrative game value, not a historical estimate.'],
      ['Built with', 'Godot 4, GDScript, 3D rendering, GeoJSON'],
    ],
    links: [['Code on GitHub', 'https://github.com/WestphalianFresco/long-way-home-technica']],
  },
  {
    slug: 'success-metrics',
    name: 'Success Metrics',
    question: 'What makes a student successful?',
    started: '2026-09',
    kind: 'hackUMBC hackathon',
    what: 'A data project on what moves student outcomes.',
    figure: {
      base: 'success-metrics', widths: [800, 1600], width: 1600, height: 1012, fit: 'middle',
      alt: "The site's opening scene: a crayon-style drawing of a student on a campus, a signpost pointing to internships, clubs and certifications, and a city skyline with a hiring sign.",
      caption: 'The opening scene of the public site.',
    },
    rows: [
      ['You give it', "The hackathon track's student and alumni dataset."],
      ['You get', 'How major, internships, first job and student activities relate to starting salary, salary growth, time to first job and unemployment.'],
      ['How', 'Delivered three ways: a Jupyter notebook, an interactive Streamlit dashboard, and a public site.'],
      ['The catch', 'The dataset is synthetic, and the answer changes with the goal you pick.'],
      ['Built with', 'Python, pandas, Streamlit, statsmodels, Vercel'],
    ],
    links: [
      ['Open the live site', 'https://successmatrixdashboard.vercel.app'],
      ['Code on GitHub', 'https://github.com/WestphalianFresco/TSWhackUMBC'],
    ],
  },
  {
    slug: 'daru-forecast',
    name: 'Daru Forecast',
    question: 'When is my favourite restaurant quiet?',
    started: '2026-11',
    kind: 'Study, private repository',
    what: 'A small PyTorch study that forecasts hourly dinner covers for Daru in Washington, DC.',
    figure: {
      base: 'daru-forecast', widths: [800, 1600], width: 1600, height: 800, fit: 'whole', dark: true,
      alt: "Chart: two weeks of simulated hourly covers, then next week's forecast against a seasonal naive baseline.",
      caption: 'Two weeks in, one week out.',
    },
    rows: [
      ['You give it', 'Two weeks of hourly covers.'],
      ['You get', "Next week's forecast, scored against two rules anyone could apply by hand."],
      ['The catch', 'The restaurant is real. The numbers are simulated, and every result is about that simulation.'],
      ['Built with', 'Python, PyTorch, LSTM'],
    ],
    links: [],
  },
  {
    slug: 'seasonal-chinese-menu',
    name: 'Seasonal Chinese Menu',
    question: 'What should I order this week?',
    started: '2026-11',
    kind: 'Study, private repository',
    what: 'A seasonal recommender for a simulated restaurant in College Park, Maryland.',
    figure: {
      base: 'seasonal-menu', widths: [800, 1600], width: 1600, height: 1120, fit: 'whole', dark: true,
      alt: "Bar chart: each dish's predicted share next week against its usual share. Hairy crab is far above its usual share, cold dishes are below.",
      caption: "Each dish's predicted share next week against its usual share.",
    },
    rows: [
      ['You give it', 'Eight weeks of order mix, plus the calendar.'],
      ['You get', "Next week's share for each dish, scored against the same week last year and the last four weeks."],
      ['The catch', 'The dishes and festival dates are real. The orders are generated.'],
      ['Built with', 'Python, PyTorch, LSTM'],
    ],
    links: [],
  },
]

// Short entries on the projects page that do not get a page of their own.
export const smaller = [
  {
    name: 'Terminal profile card',
    url: 'https://github.com/WestphalianFresco/WestphalianFresco',
    text: 'My GitHub profile drawn as a terminal: a portrait made of text from a photo, next to stats pulled from the GitHub API and redrawn every day. The portrait on the home page comes from it.',
  },
  {
    name: 'OpenClaw guide',
    url: 'https://github.com/WestphalianFresco/openclaw-guide',
    text: 'A written guide to deploying and running a self-hosted AI agent on AWS Lightsail, for people with no coding experience.',
  },
]
