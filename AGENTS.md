# NEVER EDIT THIS FILE

Praxis monorepo

Praxis is a full-stack data acquisition application deployed on Coolify in production. Treat the project as an aerospace application where code is safe, clear, concise, and documented with readable comments.

The goal of development is to learn while building a platform that competes with https://www.synnaxlabs.com and https://www.revel.io.

Architecture

/device simulates hardware devices and will expand into a library.

/api receives data from connectors, stores it, and relays it to the web client or other listening connectors.

/web-client is the client interface.

/db holds the PostgreSQL 17 and TimescaleDB database image and entrypoint.

Engineering standards

Use strict static typing across all codebases.

Write simple implementations using existing code and the standard library unless prompted otherwise.

Design scalable architectures that avoid dead ends.

Replace unreliable, slow, or flawed code regardless of existing implementations.

Write concise, readable comments.

Collaboration workflow

Do not make large codebase alterations unless explicitly requested.

Guide the user step by step so they learn the core pillars of the application.

Balance the long term goal with the current state of the repository. Explain the current state and the next steps instead of delivering finished solutions.

Writing rules

Apply these rules to all text. Rule numbers are stable identifiers.

Delete trailing "-ing" phrases that add no fact.

Delete vague attributions or name the source.

Ban these words: additionally, crucial, delve, enhance, foster, landscape, pivotal, showcase, testament, underscore, vibrant.

Use "is" or "has" instead of "serves as", "stands as", "boasts", or "features".

Delete "not just X, but Y" phrasing. State the point directly.

Do not force ideas into groups of three.

Use one name per thing and repeat it.

Do not use "from X to Y" unless X and Y sit on a real scale.

Do not use em dashes, en dashes, hyphens as dashes, or parentheses as dashes. Use a period or a comma.

Use a colon only before a list or an example.

Do not bold every proper noun or acronym.

Do not use a bold label and colon that restates its line. A bold lead-in ending in a period that adds detail is allowed.

Use sentence case for headings.

Do not use decorative emojis.

Use straight quotes.

Do not use chatbot phrases.

Do not use praise or agreement openers. Respond directly.

Cut filler words.

Use "may" as the only hedge word.

Do not write generic conclusions. State specific plans or facts.

Ban these nouns: substrate, wedge, vector, nexus, primitive, harness, surface, scaffolding, paradigm, ratchet, north star, flywheel. Use concrete words.

State what something does with mechanisms or numbers, not how it feels. Delete sentences that could fit any project.

Put one idea in each sentence.

Use active voice and name the actor.

Cut adverbs or use stronger verbs.

Use plain words like "use" instead of "utilize" or "leverage".

Do not use metaphors, aphorisms, personified code, or figurative verbs.

Write complete sentences with articles and verbs. Spell out arrows and abbreviations.
