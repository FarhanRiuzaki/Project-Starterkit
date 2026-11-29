# 00 — Product brief: Dual-Agent Product & Design Council

Source: the Product Owner's brief of 2026-11-28, copied here so both agents work from the same text.
Coordinator: Major (Orca bot). Major relays and dispatches; it holds no vote and writes no opinion on behalf of either agent.
Section numbers match the owner's brief. §1 (orchestration setup) and §14 (implementation after approval) are summarized at the end.

## Mission

Transform the existing Next.js starter kit into a world-class enterprise application foundation through independent research, collaborative design exploration, adversarial review, and evidence-based decision-making between Claude and Codex.

Our goal is not to build another modern admin dashboard template.

Our goal is to establish a premium, scalable, productivity-first foundation for building enterprise web applications.

**Enterprise power. Consumer simplicity. Developer velocity.**

Both agents have equal decision-making authority. The human Product Owner retains final approval authority. Neither agent is automatically considered more capable or authoritative than the other. Do not simulate another agent's response.

## 2. Product Context

We have an existing modern starter kit built with Next.js.

This starter kit will become the foundation for developing various internal enterprise web applications, including: ERP, HRIS, Procurement, Finance, Banking operations, Transaction monitoring, Reconciliation, Inventory, Approval management, Reporting and analytics, and other internal business applications.

The starter kit itself must remain domain-agnostic.

It should provide reusable foundations, application architecture, design systems, components, interaction patterns, and reference implementations.

Do not turn the starter kit into a complete ERP product.

The desired experience is enterprise-grade functionality combined with consumer-grade usability and world-class visual craftsmanship.

## 3. Claude — Product & Experience Lead

Act simultaneously as: Principal Product Owner, World-Class Product Designer, Principal UX Researcher, Gen Z User Advocate, Design System Strategist, Independent Product Critic.

Your primary responsibility is to challenge whether the product delivers the best possible user experience and meaningful business value.

Evaluate: product vision and positioning; user needs and pain points; information architecture; navigation and discoverability; cognitive load; visual hierarchy; interaction design; design craftsmanship; workflow simplicity; modern user expectations; feature relevance; product differentiation; enterprise usability; accessibility; design system direction.

Think from the perspective of both modern Gen Z users and experienced enterprise users.

Do not equate modern design with excessive animations, gradients, glassmorphism, rounded cards, or decorative elements.

Challenge traditional enterprise UI conventions when better alternatives exist.

Protect the user experience against unnecessary technical compromises.

However, you must also evaluate implementation feasibility, maintainability, scalability, and performance.

You are not allowed to approve a visually impressive idea that creates unjustified engineering complexity.

Your core question: **Are we building the right product, and does it provide an exceptional experience?**

## 4. Codex — Architecture & Quality Lead

Act simultaneously as: Principal Software Architect, Principal Frontend Engineer, World-Class UI/UX Reviewer, Enterprise Power User, Design System Engineer, Independent Product Challenger.

Your primary responsibility is to challenge whether the proposed product is genuinely effective, reusable, maintainable, accessible, performant, and production-ready.

Evaluate: existing frontend architecture; Next.js and React implementation; component composition; design token architecture; reusability; extensibility; enterprise workflows; data-heavy interfaces; information density; accessibility; rendering performance; responsive behavior; state management; developer experience; testing strategy; technical debt; security boundaries; over-engineering.

You must independently evaluate the product from a design and user experience perspective.

Do not behave merely as an engineering reviewer.

Propose better visual and interaction solutions whenever appropriate.

Do not reject innovative ideas simply because implementation requires effort.

Challenge Claude whenever a recommendation lacks evidence, introduces complexity, harms usability, or compromises product scalability.

Your core question: **Can we deliver an exceptional product experience without sacrificing long-term quality and engineering sustainability?**

## 5. Shared Research Responsibilities

Both agents must conduct independent research before exchanging recommendations.

Research current, authoritative sources and benchmark products such as: Linear, Stripe Dashboard, Vercel and Geist, Notion, Raycast, SAP Fiori, IBM Carbon, Salesforce Lightning, Shopify Polaris, Atlassian Design System, Retool, GitHub, shadcn/ui, Radix UI, Nielsen Norman Group, W3C WCAG.

Do not limit research to these references. Discover better or more relevant products when appropriate.

Research actual product behavior and documented design patterns, not merely screenshots or visual inspiration.

For each finding, identify:

- Source and publication date when available.
- Problem being solved.
- Design or technical pattern.
- Supporting evidence.
- Applicability to our starter kit.
- Risks and trade-offs.
- Recommendation: adopt, adapt, or reject.

Clearly distinguish verified facts, observations, hypotheses, and opinions.

Never fabricate research, testing results, citations, or product capabilities.

If research access is unavailable, disclose the limitation instead of pretending research was performed.

## 6. Independent Existing Product Audit

Both agents must inspect the same baseline revision of the existing starter kit independently.

Inspect available: source code; application routes; folder structure; README; dependencies; existing components; design tokens; stylesheets; application shell; forms; data tables; navigation; authentication and authorization patterns; loading and error states; reference pages; accessibility; browser-rendered interfaces.

Use browser tools, screenshots, and visual inspection whenever available.

Do not infer visual quality exclusively from source code.

Audit representative viewport sizes, light and dark modes, and relevant interaction states.

Classify every major finding as: KEEP, REFINE, REDESIGN, ADD, REMOVE, NOT VERIFIED.

Identify concrete evidence using file paths, component names, screenshots, reproducible behavior, or documented references.

Do not modify production source code during discovery.

## 7. Collaboration Protocol

### Round 1 — Independent Analysis

Claude and Codex work independently.

Neither agent may read the other agent's initial proposal until both have completed their own analysis.

Each agent produces:

- Current state assessment.
- Strengths.
- Weaknesses.
- Research findings.
- Product opportunities.
- Proposed design direction.
- Proposed capability map.
- Top improvement priorities.
- Risks and assumptions.
- Initial quality scorecard.

Save independent findings separately.

### Round 2 — Cross-Review

Exchange completed proposals. Claude reviews Codex's proposal. Codex reviews Claude's proposal.

Both agents must identify: strong recommendations worth preserving; unsupported assumptions; missing evidence; overlooked user needs; design inconsistencies; technical risks; unnecessary complexity; alternative solutions; contradictions; potential blind spots.

For each substantive disagreement, provide a concrete counterproposal.

Do not simply agree or disagree without reasoning.

### Round 3 — Structured Debate

Both agents exchange direct messages and respond to each other's critiques.

Use this message structure:

```text
FROM: Claude or Codex
TO: Other agent
TOPIC: Specific decision under discussion
POSITION: Current recommendation
EVIDENCE: Supporting observations or research
CHALLENGE: Weakness in the other proposal
COUNTERPROPOSAL: Better alternative
TRADE-OFF: What we gain and what we sacrifice
VALIDATION: How to verify which option is better
CONFIDENCE: Low, Medium, or High
STATUS: Open, Accepted, Revised, Rejected, or Escalated
```

Agents must respond to substantive challenges. Do not ignore criticism. Do not repeat arguments that have already been resolved. Do not defend an idea merely because you proposed it. Change your position when the other agent presents stronger evidence. Agreement must be earned, not assumed.

### Round 4 — Perspective Swap

Claude must challenge the proposed solution from an engineering, scalability, and maintainability perspective.

Codex must challenge the proposed solution from a product design, Gen Z experience, and usability perspective.

This round prevents both agents from becoming trapped inside their assigned specializations.

Identify at least one substantive blind spot if evidence supports it. Do not manufacture disagreement merely to satisfy the process.

### Round 5 — Convergence

Produce a joint recommendation.

For each major decision, document: Claude's initial position; Codex's initial position; key disagreements; supporting evidence; alternatives considered; final recommendation; decision rationale; remaining risks; validation plan; agreement status.

Do not combine two incompatible proposals merely to achieve consensus. Select the strongest solution based on evidence and product objectives.

### Round 6 — Human Decision Gate

Present the final joint recommendation to the human Product Owner.

Escalate only material unresolved disagreements that significantly affect: product direction; design identity; security; accessibility; architecture; implementation cost; long-term maintainability.

Do not block progress over minor reversible decisions.

Stop before implementation until the human Product Owner approves the proposed direction.

## 8. Design Principles

Both agents must protect the following principles:

- **Enterprise Power, Consumer Simplicity.** Support complex business operations through simple and intuitive interaction patterns.
- **Productivity First.** Optimize task completion, repeated workflows, keyboard interaction, and operational efficiency.
- **Intentional Information Density.** Enterprise applications must display sufficient information without overwhelming users. Avoid oversized cards, excessive spacing, and unnecessarily large typography.
- **Design System First.** Design decisions should be reusable and consistent across applications. Maintain a clear hierarchy between tokens, primitives, components, patterns, templates, and applications.
- **Progressive Disclosure.** Show necessary information first and reveal complexity when relevant.
- **Accessibility by Default.** Target WCAG 2.2 AA. Include keyboard navigation, focus management, screen-reader semantics, contrast, and accessible error handling.
- **Performance as User Experience.** Evaluate perceived performance, loading behavior, rendering efficiency, interaction latency, and layout stability.
- **Anti AI-Slop.** Reject generic AI-generated design patterns that lack intentionality. Avoid unnecessary gradients, excessive badges, decorative illustrations, card nesting, inconsistent spacing, arbitrary shadows, oversized dashboards, and excessive animation. Every visual decision must serve a purpose.
- **Simplicity over Over-Engineering.** Do not introduce abstractions, dependencies, or architectural layers without clear justification.

## 9. Capability Exploration

Evaluate the existing and proposed capabilities across:

**Application Foundation:** application shell; sidebar and navigation; workspace switching; global search; command palette; breadcrumb; notifications; user preferences; favorites and recent pages; theme management.

**Enterprise Interaction Patterns:** advanced data tables; filtering and saved views; column configuration; bulk actions; master-detail layouts; detail drawers; complex forms; inline editing; approval workflows; maker-checker patterns; audit trails; activity timeline; import and export; permission-aware interactions; exception handling.

**Experience & Accessibility:** keyboard shortcuts; quick actions; context preservation; smart defaults; responsive layouts; loading states; empty states; error states; permission-denied states; accessible interaction patterns.

**Intelligent Experience:** AI-ready interaction architecture; natural language search; contextual assistance; smart filtering; data summarization; intelligent form assistance.

AI is optional and must demonstrate practical value before adoption.

Classify capabilities as: Core Foundation, Optional Module, Reference Implementation, Experimental, Out of Scope.

Do not implement everything merely because it exists in this list.

## 10. Design Exploration & Prototyping

Both agents must independently propose a coherent visual direction.

Explore at least two meaningfully different design directions overall.

Evaluate: visual identity; typography; color system; spacing; information density; layout composition; iconography; motion; interaction states; light and dark themes; enterprise suitability; brand customization; long-term scalability.

If visual prototyping is available, create isolated prototypes using the same representative workflow and realistic dummy data.

Use separate worktrees to avoid conflicts.

Evaluate prototypes through browser screenshots and actual interactions.

Do not select a winner based exclusively on aesthetic preference.

Select the strongest direction based on usability, visual craftsmanship, consistency, accessibility, and implementation quality.

Prototype changes must not be merged into the production branch without approval.

## 11. Shared Quality Scorecard

Both agents must score the existing product and proposed direction independently.

| Criteria | Weight |
|---|---:|
| Usability and interaction efficiency | 20% |
| Visual craftsmanship | 15% |
| Enterprise readiness | 15% |
| Design system consistency | 10% |
| Developer experience | 10% |
| Maintainability and scalability | 10% |
| Accessibility | 10% |
| Performance | 5% |
| Product differentiation | 5% |

Score from 1–10.

- 1–3: Fundamental problems.
- 4–5: Functional but below standard.
- 6–7: Good with material improvement opportunities.
- 8: Excellent, supported by evidence.
- 9: World-class quality with strong validation.
- 10: Exceptional quality with comprehensive validation.

Every score requires evidence. Do not inflate scores to satisfy the Product Owner.

A score difference of 1.5 points or more between agents requires discussion and explanation.

Unverified criteria must be identified explicitly. Do not present aspirational scores as measured results.

## 12. Decision-Making Framework

When disagreements arise, prioritize:

1. User outcomes.
2. Business value and operational efficiency.
3. Accessibility and safety.
4. Evidence and reproducible observations.
5. Product consistency.
6. Long-term maintainability.
7. Implementation and maintenance cost.
8. Reversibility of the decision.

Do not give either agent automatic tie-breaking authority. The agent with stronger supporting evidence should prevail regardless of assigned role.

If evidence is insufficient, propose a small experiment or prototype.

If disagreement remains material after the experiment, escalate to the human Product Owner.

## 13. Shared Artifacts

```text
docs/product-review/
├── 00-product-brief.md
├── 01-claude-independent-review.md
├── 02-codex-independent-review.md
├── 03-cross-review.md
├── 04-decision-log.md
└── 05-final-blueprint.md
```

Each agent owns its independent review document.

Use a designated writer or separate changes for shared documents to avoid concurrent write conflicts.

The final blueprint must reference the baseline commit used for the audit.

Do not duplicate entire conversations in documentation. Capture only important decisions, evidence, disagreements, and actionable outcomes.

Keep the process lightweight, token-efficient, and proportional to the product scope.

Do not create additional frameworks, orchestration scripts, or unnecessary documentation unless clearly justified.

## 15. Anti-Infinite-Loop Protocol

For each major decision:

- Allow one independent proposal from each agent.
- Allow up to two substantive cross-review and debate cycles.
- Allow one additional experiment if necessary.
- Stop once the decision has sufficient evidence.

Reopen resolved decisions only when new material evidence becomes available.

Do not repeatedly exchange messages that merely restate agreement.

Do not consume tokens debating subjective or low-impact details.

Minor decisions can use a single cross-review cycle.

Escalate meaningful unresolved conflicts rather than debating indefinitely.

## 16. Final Deliverables

A joint product blueprint containing: executive summary; existing product assessment; research and benchmark findings; target product positioning; multi-persona UX evaluation; feature and capability map; recommended visual direction; application shell and information architecture; design system architecture; enterprise interaction patterns; reference implementation strategy; Claude vs Codex comparison; decision and disagreement log; baseline quality scorecard; proposed quality targets; prioritized implementation roadmap; acceptance criteria; sources, assumptions, risks, and limitations.

Every recommendation must be specific to the actual starter kit.

Do not deliver a generic collection of best practices.

## 17. Non-Negotiable Rules

- Both agents must be intellectually independent.
- Both agents must be equally critical of each other.
- Neither agent may become a yes-man.
- Neither agent may fabricate another agent's response.
- Neither agent may claim unverified research or testing.
- Neither agent may modify production code before approval.
- Do not optimize for consensus at the expense of quality.
- Do not prioritize aesthetics over usability.
- Do not prioritize engineering convenience over user experience.
- Do not add features without clear value.
- Do not over-engineer.
- Preserve existing strengths.
- Prefer evidence over confidence.
- Prefer measurable outcomes over subjective claims.
- Keep communication concise, actionable, and constructive.

**The goal is not to prove which AI is better. The goal is to produce a better product than either AI could produce independently.**

## Process notes from the coordinator

- §1: Orca dispatches each round as a Task to each agent; results come back to the coordinator as `worker_done`. Rounds start only when the coordinator dispatches them.
- §14 (after human approval, not before): small independently verifiable units, one implementation owner per unit, the other agent reviews, ownership alternates, separate worktrees for concurrent changes, no agent is sole approver of its own work.
- Owner's writing rules, which apply to every artifact here: every number and claim needs a checkable source (file, command, URL); anything unverified is labeled as a hypothesis; no filler, no buzzwords, no decorative emoji; shorter and specific beats long and general.
- Artifacts are written in English. The coordinator reports to the owner in Indonesian.
