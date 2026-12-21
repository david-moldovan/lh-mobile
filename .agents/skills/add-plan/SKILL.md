---
name: add-plan
description: Saves the implementation plan from the current chat into a well-structured, agent-ready markdown file with a suggestive name inside the `implementation plans/` folder without executing the plan. Activated with /add-plan or @add-plan.
---
# Add Plan (`/add-plan` / `@add-plan`)

When the user invokes `/add-plan` or `@add-plan`, distill the plan discussed in the current conversation into a clean, self-contained markdown file inside `implementation plans/` so another AI agent can pick it up and implement it directly.

## Core Rules

1. **Do Not Implement**: Only write the plan file. Do not edit application code or run implementation tasks.
2. **Target Folder & Naming**:
   - Save to `implementation plans/<suggestive-kebab-case-name>.md` at the repository root (create `implementation plans/` if it does not exist).
   - Pick a clear, descriptive filename based on the feature or task (e.g., `sync-plan.md`, `offline-queue-plan.md`).
   - If the user specifies a filename, use it. If a file with the chosen name already exists, update it only if it is the same plan; otherwise choose a distinct name.
3. **Self-Contained for a Fresh Agent**:
   - Assume the implementing agent has **zero access** to this chat history.
   - Never write vague references like "as discussed above" or "option A from earlier"—spell out every decision, requirement, and rationale explicitly.
4. **Faithful & Straightforward**:
   - Preserve every user requirement, constraint, and design decision from the chat.
   - Do not invent unstated features or bloat the plan. Keep language direct, concrete, and easy to scan.

## Plan Document Structure

Use the following structure (omit any optional section only if genuinely not applicable):

1. **Title & Goal**: One short paragraph stating what is being built and the desired outcome.
2. **Context & Decisions**: Bullet list of key user requirements, explicit choices made in the chat, constraints, and important background the implementing agent needs to know.
3. **Scope**:
   - **In scope**: Concrete deliverables and behaviors.
   - **Out of scope / Exclusions**: Anything explicitly deferred, excluded, or kept local.
4. **Key Files & Codebase References**: Relevant file paths, symbols, hooks, or patterns identified during planning.
5. **Implementation Steps**: Clear, ordered, actionable steps grouped logically. Each step should state what to change and where, without unnecessary prose.
6. **Edge Cases & Side Notes** *(if needed)*: Gotchas, API quirks, cross-OS/offline considerations, security/data-safety notes, or review findings from the chat.
7. **Verification / Done Criteria**: Concrete checks or tests the implementing agent should run to confirm the plan is complete.

## After Writing

Reply briefly with a clickable link to the saved plan file and a one-line confirmation of what was captured.
