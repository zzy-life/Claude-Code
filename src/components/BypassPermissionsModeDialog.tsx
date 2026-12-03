import React from 'react';
import { logEvent } from 'src/services/analytics/index.js';
import { Box, Link, Newline, Text } from '../ink.js';
import { useKeybinding } from '../keybindings/useKeybinding.js';
import { logError } from '../utils/log.js';
import { updateSettingsForSource } from '../utils/settings/settings.js';
import { ConfigurableShortcutHint } from './ConfigurableShortcutHint.js';
import { Select } from './CustomSelect/index.js';
import { Dialog } from './design-system/Dialog.js';

type Props = {
  onAccept(): void;
  onDecline(): void;
  consentOnly?: boolean;
  onCycleMode?(): void;
  isConsentCurrent?(): boolean;
};

export function BypassPermissionsModeDialog({ onAccept, onDecline, consentOnly, onCycleMode, isConsentCurrent }: Props) {
  // Modal Select disables PromptInput's chat bindings; keep only mode cycling active.
  useKeybinding('confirm:cycleMode', () => onCycleMode?.(), { context: 'Confirmation', isActive: !!onCycleMode });
  useKeybinding('chat:cycleMode', () => onCycleMode?.(), { context: 'Chat', isActive: !!onCycleMode });
  React.useEffect(() => {
    logEvent('tengu_bypass_permissions_mode_dialog_shown', {});
  }, []);

  function onChange(value: string) {
    if (isConsentCurrent && !isConsentCurrent()) {
      return;
    }
    if (value === 'decline') {
      onDecline();
      return;
    }
    if (value !== 'accept') {
      return;
    }
    const result = updateSettingsForSource('userSettings', {
      skipDangerousModePermissionPrompt: true
    });
    if (result.error) {
      logError(result.error);
      return;
    }
    logEvent('tengu_bypass_permissions_mode_dialog_accept', {});
    onAccept();
  }

  function handleEscape() {
    onDecline();
  }

  return <Dialog title={consentOnly ? 'Allow Bypass Permissions mode on this installation?' : 'WARNING: Claude Code running in Bypass Permissions mode'} color="error" onCancel={handleEscape}>
    <Box flexDirection="column" gap={1}>
      <Text>In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands.<Newline />This mode should only be used in a sandboxed container/VM that has restricted internet access and can easily be restored if damaged.</Text>
      <Text>By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.</Text>
      <Text>Consent is saved for this user across all directories and future launches. Declining skips bypass mode for this launch only; you will be asked again next time.</Text>
      {consentOnly && <Text>Accepting does not turn bypass mode on. Select it later with Shift+Tab when needed.</Text>}
      {onCycleMode && <Text dimColor><ConfigurableShortcutHint action="chat:cycleMode" context="Chat" fallback="shift+tab" description="skip this mode without enabling it" /></Text>}
      <Link url="https://code.claude.com/docs/en/security" />
    </Box>
    <Select options={[
      { label: 'No, skip for this launch', value: 'decline' },
      { label: 'Yes, I accept', value: 'accept' }
    ]} onChange={onChange} onCancel={handleEscape} />
  </Dialog>;
}
