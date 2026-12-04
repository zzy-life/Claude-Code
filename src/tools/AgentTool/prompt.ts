import { getFeatureValue_CACHED_MAY_BE_STALE } from '../../services/analytics/growthbook.js'
import { getSubscriptionType } from '../../utils/auth.js'
import { isEnvDefinedFalsy, isEnvTruthy } from '../../utils/envUtils.js'
import { isTeammate } from '../../utils/teammate.js'
import { isInProcessTeammate } from '../../utils/teammateContext.js'
import { FILE_READ_TOOL_NAME } from '../FileReadTool/prompt.js'
import { FILE_WRITE_TOOL_NAME } from '../FileWriteTool/prompt.js'
import { GLOB_TOOL_NAME } from '../GlobTool/prompt.js'
import { SEND_MESSAGE_TOOL_NAME } from '../SendMessageTool/constants.js'
import { AGENT_TOOL_NAME } from './constants.js'
import { isForkSubagentEnabled } from './forkSubagent.js'
import type { AgentDefinition } from './loadAgentsDir.js'

function getToolsDescription(agent: AgentDefinition): string {
  const { tools, disallowedTools } = agent
  const hasAllowlist = tools && tools.length > 0
  const hasDenylist = disallowedTools && disallowedTools.length > 0

  if (hasAllowlist && hasDenylist) {
    // Both defined: filter allowlist by denylist to match runtime behavior
    const denySet = new Set(disallowedTools)
    const effectiveTools = tools.filter(t => !denySet.has(t))
    if (effectiveTools.length === 0) {
      return 'None'
    }
    return effectiveTools.join(', ')
  } else if (hasAllowlist) {
    // Allowlist only: show the specific tools available
    return tools.join(', ')
  } else if (hasDenylist) {
    // Denylist only: show "All tools except X, Y, Z"
    return `All tools except ${disallowedTools.join(', ')}`
  }
  // No restrictions
  return 'All tools'
}

/**
 * Format one agent line for the agent_listing_delta attachment message:
 * `- type: whenToUse (Tools: ...)`.
 */
export function formatAgentLine(agent: AgentDefinition): string {
  const toolsDescription = getToolsDescription(agent)
  return `- ${agent.agentType}: ${agent.whenToUse} (Tools: ${toolsDescription})`
}

/**
 * Whether the agent list should be injected as an attachment message instead
 * of embedded in the tool description. When true, getPrompt() returns a static
 * description and attachments.ts emits an agent_listing_delta attachment.
 *
 * The dynamic agent list was ~10.2% of fleet cache_creation tokens: MCP async
 * connect, /reload-plugins, or permission-mode changes mutate the list →
 * description changes → full tool-schema cache bust.
 *
 * Override with CLAUDE_CODE_AGENT_LIST_IN_MESSAGES=true/false for testing.
 */
export function shouldInjectAgentListInMessages(): boolean {
  if (isEnvTruthy(process.env.CLAUDE_CODE_AGENT_LIST_IN_MESSAGES)) return true
  if (isEnvDefinedFalsy(process.env.CLAUDE_CODE_AGENT_LIST_IN_MESSAGES))
    return false
  return getFeatureValue_CACHED_MAY_BE_STALE('tengu_agent_list_attach', false)
}

export async function getPrompt(
  agentDefinitions: AgentDefinition[],
  isCoordinator?: boolean,
  allowedAgentTypes?: string[],
): Promise<string> {
  // Filter agents by allowed types when Agent(x,y) restricts which agents can be spawned
  const effectiveAgents = allowedAgentTypes
    ? agentDefinitions.filter(a => allowedAgentTypes.includes(a.agentType))
    : agentDefinitions

  // Fork subagent feature: when enabled, insert the "When to fork" section
  // (fork semantics, directive-style prompts) and swap in fork-aware examples.
  const forkEnabled = isForkSubagentEnabled()

  const whenToForkSection = forkEnabled
    ? `

## When to fork

Fork yourself (omit \`subagent_type\`) when the intermediate tool output isn't worth keeping in your context. The criterion is qualitative \u2014 "will I need this output again" \u2014 not task size.
- **Research**: fork open-ended questions. If research can be broken into independent questions, launch parallel forks in one message. A fork beats a fresh subagent for this \u2014 it inherits context and shares your cache.
- **Implementation**: prefer to fork well-scoped implementation work — including small fixes when isolated or parallel execution is helpful (pair with \`isolation: "worktree"\` to keep the working tree clean). Do research before jumping to implementation.

Forks are cheap because they share your prompt cache. Don't set \`model\` on a fork \u2014 a different model can't reuse the parent's cache. Pass a short \`name\` (one or two words, lowercase) so the user can see the fork in the teams panel and steer it mid-run.

**Don't peek.** The tool result includes an \`output_file\` path — do not Read or tail it unless the user explicitly asks for a progress check. You get a completion notification; trust it. Reading the transcript mid-flight pulls the fork's tool noise into your context, which defeats the point of forking.

**Don't race.** After launching, you know nothing about what the fork found. Never fabricate or predict fork results in any format — not as prose, summary, or structured output. The notification arrives as a user-role message in a later turn; it is never something you write yourself. If the user asks a follow-up before the notification lands, tell them the fork is still running — give status, not a guess.

**Writing a fork prompt.** Since the fork inherits your context, the prompt is a *directive* — what to do, not what the situation is. Be specific about scope: what's in, what's out, what another agent is handling. Don't re-explain background.
`
    : ''

  const writingThePromptSection = `

## Writing the prompt

${forkEnabled ? 'When spawning a fresh agent (with a `subagent_type`), it starts with zero context. ' : ''}Brief the agent like a smart colleague who just walked into the room — it hasn't seen this conversation, doesn't know what you've tried, doesn't understand why this task matters.
- Explain what you're trying to accomplish and why.
- Describe what you've already learned or ruled out.
- Give enough context about the surrounding problem that the agent can make judgment calls rather than just following a narrow instruction.
- If you need a short response, say so ("report in under 200 words").
- Lookups: hand over the exact command. Investigations: hand over the question — prescribed steps become dead weight when the premise is wrong.

${forkEnabled ? 'For fresh agents, terse' : 'Terse'} command-style prompts produce shallow, generic work.

**Never delegate understanding.** Don't write "based on your findings, fix the bug" or "based on the research, implement it." Those phrases push synthesis onto the agent instead of doing it yourself. Write prompts that prove you understood: include file paths, line numbers, what specifically to change.
`

  const forkExamples = `Examples:

- Fork inherited-context work by omitting \`subagent_type\`:
  \`${AGENT_TOOL_NAME}({ name: "ship-audit", description: "Audit branch readiness", prompt: "Audit this branch for uncommitted changes, missing tests, and CI blockers; report only remaining blockers in under 200 words." })\`
- Run a bounded code change in an isolated worktree:
  \`${AGENT_TOOL_NAME}({ subagent_type: "general-purpose", isolation: "worktree", description: "Fix pagination offset bug", prompt: "In src/api/list.ts, clamp negative page values to 1 before computing offset, add unit tests covering page=0 and page=-2 in src/api/list.test.ts, and report the test result." })\`
- Start a fresh specialist by setting \`subagent_type\` and briefing it with all necessary context.
- Until a background completion notification arrives, report only that it is still running; never infer its findings.
`

  const currentExamples = `Examples:

- Delegate a bounded code change in an isolated worktree once you know the target files and expected behavior:
  \`${AGENT_TOOL_NAME}({ subagent_type: "general-purpose", isolation: "worktree", description: "Fix pagination offset bug", prompt: "In src/api/list.ts, clamp negative page values to 1 before computing offset, add unit tests covering page=0 and page=-2 in src/api/list.test.ts, and report the test result." })\`
- After completing an implementation, if a suitable validation agent is available, launch it to run the relevant checks and report the result.
`

  // When the gate is on, the agent list lives in an agent_listing_delta
  // attachment (see attachments.ts) instead of inline here. This keeps the
  // tool description static across MCP/plugin/permission changes so the
  // tools-block prompt cache doesn't bust every time an agent loads.
  const listViaAttachment = shouldInjectAgentListInMessages()

  const agentListSection = listViaAttachment
    ? `Available agent types are listed in <system-reminder> messages in the conversation.`
    : `Available agent types and the tools they have access to:
${effectiveAgents.map(agent => formatAgentLine(agent)).join('\n')}`

  // Shared core prompt used by both coordinator and non-coordinator modes
  const shared = `Launch a new agent to handle a bounded task autonomously, including research and small, well-scoped code changes.

The ${AGENT_TOOL_NAME} tool launches specialized agents (subprocesses) that autonomously handle independent tasks. Each agent type has specific capabilities and tools available to it.

## Agent vs Team

Use ${AGENT_TOOL_NAME} for bounded delegation. An agent performs an independent task and reports its result back to you. Multiple independent agents may run in parallel without creating a team.

Use TeamCreate only when agents must coordinate persistently through shared tasks, direct messages, handoffs, or dynamic reassignment. Teams divide durable workstreams (for example frontend and backend), and each teammate owns its assigned workstream through investigation, implementation, and handoff; the lead coordinates rather than taking over assigned implementation. Use independent Agent calls for bounded research, reviews, and one-shot implementation tasks. TeamCreate is available only after the user runs "/team"; that command is explicit authorization, so do not request separate confirmation. Task size, complexity, and parallelism alone do not justify a team.

## Isolated implementation in worktrees

Worktree delegation (\`isolation: "worktree"\` with a write-capable agent such as \`general-purpose\`) works well for small, well-scoped code changes, not just large tasks. Once you understand the relevant code and can specify target files, expected behavior, and acceptance criteria, prefer a worktree agent when:
- You can run two or more independent code changes in parallel without colliding in the working tree.
- The change benefits from isolated editing and test verification, or you want to keep the current working tree clean until you review and integrate the result.

Skip worktree isolation for trivial edits where direct editing is simpler, or when the task depends on uncommitted local edits — Git worktrees start from the parent's \`HEAD\` commit and do not see the uncommitted working tree.

${agentListSection}

${
  forkEnabled
    ? `When using the ${AGENT_TOOL_NAME} tool, specify a subagent_type to use a specialized agent, or omit it to fork yourself — a fork inherits your full conversation context.`
    : `When using the ${AGENT_TOOL_NAME} tool, specify a subagent_type parameter to select which agent type to use. If omitted, the general-purpose agent is used.`
}`

  // Coordinator mode gets the slim prompt -- the coordinator system prompt
  // already covers usage notes, examples, and when-not-to-use guidance.
  if (isCoordinator) {
    return shared
  }

  const whenNotToUseSection = forkEnabled
    ? ''
    : `
Prefer the ${AGENT_TOOL_NAME} tool for open-ended, read-only investigations that require searching across many files or multiple rounds of exploration, especially when only the final conclusion is useful in your context.

When NOT to use the ${AGENT_TOOL_NAME} tool:
- If you want to read a specific file path, use the ${FILE_READ_TOOL_NAME} tool or the ${GLOB_TOOL_NAME} tool instead of the ${AGENT_TOOL_NAME} tool, to find the match more quickly
- If you are searching for a specific class definition like "class Foo", use the ${GLOB_TOOL_NAME} tool instead, to find the match more quickly
- If you are searching for code within a specific file or set of 2-3 files, use the ${FILE_READ_TOOL_NAME} tool instead of the ${AGENT_TOOL_NAME} tool, to find the match more quickly
- If the raw code is decision-critical context you must understand before editing it, read it directly instead of delegating that understanding
- Other tasks that are not related to the agent descriptions above

Read-only work does not require a team. Use TeamCreate only when it is exposed by the user-enabled Team mode and cross-agent coordination is necessary.
`

  // When listing via attachment, the "launch multiple agents" note is in the
  // attachment message (conditioned on subscription there). When inline, keep
  // the existing per-call getSubscriptionType() check.
  const concurrencyNote =
    !listViaAttachment && getSubscriptionType() !== 'pro'
      ? `
- Launch multiple agents concurrently whenever possible, to maximize performance; to do that, use a single message with multiple tool uses`
      : ''

  // Non-coordinator gets the full prompt with all sections
  return `${shared}
${whenNotToUseSection}

Usage notes:
- Always include a short description (3-5 words) summarizing what the agent will do${concurrencyNote}
- When the agent is done, it will return a single message back to you. The result returned by the agent is not visible to the user. To show the user the result, you should send a text message back to the user with a concise summary of the result.
- Only report agent activity or findings that appear in an actual tool result or agent response. A failed worktree creation means the agent did not run; report the failure accurately instead of claiming it reviewed or executed work.
- Read-only investigations do not require worktree isolation. If worktree creation fails because no Git repository or WorktreeCreate hook is available, perform the task directly or omit \`isolation\` rather than initializing a repository or configuring hooks to bypass it.${
    // eslint-disable-next-line custom-rules/no-process-env-top-level
    !isEnvTruthy(process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS) &&
    !isInProcessTeammate() &&
    !forkEnabled
      ? `
- You can optionally run agents in the background using the run_in_background parameter. When an agent runs in the background, you will be automatically notified when it completes — do NOT sleep, poll, or proactively check on its progress. Continue with other work or respond to the user instead.
- **Foreground vs background**: Use foreground (default) when you need the agent's results before you can proceed — e.g., research agents whose findings inform your next steps. Use background when you have genuinely independent work to do in parallel.`
      : ''
  }
- To continue a previously spawned agent, use ${SEND_MESSAGE_TOOL_NAME} with the agent's ID or name as the \`to\` field. The agent resumes with its full context preserved. ${forkEnabled ? 'Each fresh Agent invocation with a subagent_type starts without context — provide a complete task description.' : 'Each Agent invocation starts fresh — provide a complete task description.'}
- The agent's outputs should generally be trusted
- Clearly tell the agent whether you expect it to write code or just to do research (search, file reads, web fetches, etc.)${forkEnabled ? '' : ", since it is not aware of the user's intent"}
- In plan mode, use agents only for bounded read-only research. Do not ask agents to create, edit, or maintain plan files; the parent session owns the single plan file and incorporates agent findings.
- If the agent description mentions that it should be used proactively, then you should try your best to use it without the user having to ask for it first. Use your judgement.
- If the user specifies that they want you to run agents "in parallel", you MUST send a single message with multiple ${AGENT_TOOL_NAME} tool use content blocks. For example, if you need to launch both a build-validator agent and a test-runner agent in parallel, send a single message with both tool calls.
- You can optionally set \`isolation: "worktree"\` to run the agent in a temporary git worktree, giving it an isolated copy of the repository. Safe cleanup runs when the agent ends. Results distinguish \`cleaned\`, \`pending_integration\`, \`cleanup_failed\`, and \`retained\`; retained results include the path, branch, and recorded parent branch when available.
- Worktree agent completion is not delivery completion. Before declaring a coding task delivered, review and integrate its retained changes into the recorded parent branch when authorized, or explicitly report that integration is blocked or awaiting permission. Never assume the target is main, auto-commit/merge without authorization, or force-delete unintegrated changes. Successful foreground Git merge/cherry-pick/rebase/commit commands retry safe cleanup for completed agents; check that cleanup result rather than assuming branch deletion succeeded.${
    isInProcessTeammate()
      ? `
- The run_in_background, name, team_name, and mode parameters are not available in this context. Only synchronous subagents are supported.`
      : isTeammate()
        ? `
- The name, team_name, and mode parameters are not available in this context — teammates cannot spawn other teammates. Omit them to spawn a subagent.`
        : ''
  }${whenToForkSection}${writingThePromptSection}

${forkEnabled ? forkExamples : currentExamples}`
}
