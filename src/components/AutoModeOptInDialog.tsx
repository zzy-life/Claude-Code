import React from 'react';
import { logEvent } from 'src/services/analytics/index.js';
import { Box, Text } from '../ink.js';
import { useKeybinding } from '../keybindings/useKeybinding.js';
import { updateSettingsForSource } from '../utils/settings/settings.js';
import { logError } from '../utils/log.js';
import { ConfigurableShortcutHint } from './ConfigurableShortcutHint.js';
import { Select } from './CustomSelect/index.js';
import { Dialog } from './design-system/Dialog.js';

export const AUTO_MODE_DESCRIPTION = 'Auto mode uses a separate model to review tool permission requests, which incurs additional model charges. The review can make mistakes and allow harmful actions or reject safe ones. Some actions still require manual approval. A denial blocks only the requested action and returns its reason; agents and already running commands continue. Subagent denials are reported to their parent. Human-only approval uses the tool-permission dialog, not ordinary text or question answers. Auto mode is not a sandbox and does not isolate commands, files, or network access. Only enable it in an environment where you accept these risks.';

type Props = {
  onAccept(): void;
  onDecline(): void;
  onCycleMode?(): void;
  consentOnly?: boolean;
  // Reject callbacks from a dialog invalidated by a subsequent mode change.
  isConsentCurrent?(): boolean;
};

export function AutoModeOptInDialog({ onAccept, onDecline, onCycleMode, consentOnly, isConsentCurrent }: Props) {
  // Modal Select disables PromptInput's chat bindings; keep only mode cycling active.
  useKeybinding('confirm:cycleMode', () => onCycleMode?.(), { context: 'Confirmation', isActive: !!onCycleMode });
  useKeybinding('chat:cycleMode', () => onCycleMode?.(), { context: 'Chat', isActive: !!onCycleMode });
  React.useEffect(() => {
    logEvent('tengu_auto_mode_opt_in_dialog_shown', {});
  }, []);

  function onChange(value: string) {
    if (isConsentCurrent && !isConsentCurrent()) {
      return;
    }
    if (value === 'decline') {
      logEvent('tengu_auto_mode_opt_in_dialog_decline', {});
      onDecline();
      return;
    }
    if (value !== 'accept' && value !== 'accept-default') {
      return;
    }
    const result = updateSettingsForSource('userSettings', {
      autoModeConsentVersion: 1,
      ...(value === 'accept-default' ? { permissions: { defaultMode: 'auto' as const } } : {})
    });
    if (result.error) {
      logError(result.error);
      return;
    }
    if (value === 'accept-default') {
      logEvent('tengu_auto_mode_opt_in_dialog_accept_default', {});
    } else {
      logEvent('tengu_auto_mode_opt_in_dialog_accept', {});
    }
    onAccept();
  }

  return <Dialog title={consentOnly ? 'Allow auto mode on this installation?' : 'Enable auto mode?'} color="warning" onCancel={onDecline}>
    <Box flexDirection="column" gap={1}>
      <Text>{AUTO_MODE_DESCRIPTION}</Text>
      <Text>Consent is saved for this user across all directories and future launches. Declining skips auto mode for this launch only; you will be asked again next time.</Text>
      {consentOnly && <Text>Accepting does not turn auto mode on. Select it later with Shift+Tab when needed.</Text>}
      {onCycleMode && <Text dimColor><ConfigurableShortcutHint action="chat:cycleMode" context="Chat" fallback="shift+tab" description="skip this mode without enabling it" /></Text>}
    </Box>
    <Select options={consentOnly ? [
      { label: 'Yes, I accept', value: 'accept' },
      { label: 'No, skip for this launch', value: 'decline' }
    ] : [
      { label: 'Yes, and make it my default mode', value: 'accept-default' },
      { label: 'Yes, enable auto mode', value: 'accept' },
      { label: 'No, skip for this launch', value: 'decline' }
    ]} onChange={onChange} onCancel={onDecline} />
  </Dialog>;
}
