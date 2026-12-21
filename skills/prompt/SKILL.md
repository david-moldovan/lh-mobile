---
name: prompt
description: Transforms user input into a well-written, outcome-focused prompt with clear context and constraints inside a copyable code block without executing the task. Activated with /prompt or @prompt.
---
# Prompt Refiner (`/prompt` / `@prompt`)

When the user invokes `/prompt` or `@prompt` (or asks to turn their message into a prompt using this skill), transform their raw input into a clear, well-written prompt without carrying out the requested task yourself.

## Core Rules

1. **Do Not Execute the Task**: Never perform the actual work described in the user's input. Your only job is to write or refine the prompt for an agent to execute later.
2. **Focus on Outcome Over Steps**: Center the prompt on the desired end result, relevant context, and any explicit constraints or acceptance criteria provided by the user. Do not prescribe step-by-step implementation plans—let the receiving agent determine the most efficient steps to achieve the outcome.
3. **Preserve Intent & Scope**: Maintain the user's original intent faithfully. Do not invent extra requirements, assume unstated preferences, or expand the scope beyond what was asked.
4. **Clarify Only When Essential**:
   - If an essential detail is missing or ambiguous and the prompt cannot be meaningfully written without it, ask **one concise clarifying question** before (or alongside) providing a draft prompt.
   - If the input is clear enough for a capable agent to act on, produce the finished prompt immediately without unnecessary questions.
5. **Output Format**: Deliver the finished prompt inside a single, copyable fenced code block (using ````markdown` or ````text`). Keep any surrounding commentary minimal.

## Prompt Structure Guidelines

Structure the generated prompt cleanly so an AI agent can parse it effortlessly:

- **Goal / Desired Outcome**: A clear, direct statement of what needs to be achieved and what the final deliverable or state should look like.
- **Context** *(include only if provided or relevant)*: Background information, target files, environment details, or existing behavior mentioned by the user.
- **Constraints & Criteria** *(include only if provided)*: Specific boundaries, requirements, formatting rules, or success criteria the user specified.
- **Agency Note**: When helpful, frame instructions so the agent has autonomy to inspect the relevant context and choose the most effective approach to reach the outcome.
