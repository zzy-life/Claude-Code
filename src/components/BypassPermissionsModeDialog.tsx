import React from 'react';
import { logEvent } from 'src/services/analytics/index.js';
import { Box, Link, Newline, Text } from '../ink.js';
import { useKeybinding } from '../keybindings/useKeybinding.js';
import { gracefulShutdownSync } from '../utils/gracefulShutdown.js';
import { logError } from '../utils/log.js';
import { getPermissionModeConsentDirectory, updateSettingsForSource } from '../utils/settings/settings.js';
import { ConfigurableShortcutHint } from './ConfigurableShortcutHint.js';
import { Select } from './CustomSelect/index.js';
import { Dialog } from './design-system/Dialog.js';

type Props = {
  directory: string;
  onAccept(): void;
  onDecline?(): void;
  onCycleMode?(): void;
  isConsentCurrent?(): boolean;
};

export function BypassPermissionsModeDialog({ directory, onAccept, onDecline, onCycleMode, isConsentCurrent }: Props) {
  // Modal Select disables PromptInput's chat bindings; keep only mode cycling active.
  useKeybinding('confirm:cycleMode', () => onCycleMode?.(), { context: 'Confirmation', isActive: !!onCycleMode });
  useKeybinding('chat:cycleMode', () => onCycleMode?.(), { context: 'Chat', isActive: !!onCycleMode });
  React.useEffect(() => {
    logEvent('tengu_bypass_permissions_mode_dialog_shown', {});
  }, []);

  function onChange(value: string) {
    if (getPermissionModeConsentDirectory() !== directory || (isConsentCurrent && !isConsentCurrent())) {
      return;
    }
    if (value === 'decline') {
      if (onDecline) {
        onDecline();
      } else {
        gracefulShutdownSync(1);
      }
      return;
    }
    if (value !== 'accept') {
      return;
    }
    const result = updateSettingsForSource('userSettings', {
      permissionModeConsents: { [directory]: { bypassPermissions: 1 } }
    });
    if (result.error) {
      logError(result.error);
      return;
    }
    logEvent('tengu_bypass_permissions_mode_dialog_accept', {});
    onAccept();
  }

  function handleEscape() {
    if (onDecline) {
      onDecline();
    } else {
      gracefulShutdownSync(0);
    }
  }

  return <Dialog title="WARNING: Claude Code running in Bypass Permissions mode" color="error" onCancel={handleEscape}>
    <Box flexDirection="column" gap={1}>
      <Text>In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands.<Newline />This mode should only be used in a sandboxed container/VM that has restricted internet access and can easily be restored if damaged.</Text>
      <Text>By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.</Text>
      <Text>Consent is saved only for this directory: {directory}. Other directories require separate approval.</Text>
      {onCycleMode && <Text dimColor><ConfigurableShortcutHint action="chat:cycleMode" context="Chat" fallback="shift+tab" description="skip this mode without enabling it" /></Text>}
      <Link url="https://code.claude.com/docs/en/security" />
    </Box>
    <Select options={[
      { label: onDecline ? 'No, return to default mode' : 'No, exit', value: 'decline' },
      { label: 'Yes, I accept', value: 'accept' }
    ]} onChange={onChange} onCancel={handleEscape} />
  </Dialog>;
}
