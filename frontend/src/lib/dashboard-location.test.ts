import { describe, expect, it } from 'vitest';
import {
  agentDmPath,
  agentPath,
  chatAgentDiscordPath,
  chatAgentDmPath,
  chatAgentPath,
  chatGroupPath,
  computerPath,
  computerTerminalPath,
  endpointPath,
  parseDashboardPath,
  SETTINGS_PAGES,
  settingsPath,
  ticketNumber,
  ticketPath,
} from './dashboard-location';

describe('dashboard paths', () => {
  it('resolves stable tabs and nested conversations', () => {
    expect(parseDashboardPath('/')).toMatchObject({ kind: 'root', tab: 'chat' });
    expect(parseDashboardPath('/agents')).toMatchObject({ kind: 'agents-list' });
    expect(parseDashboardPath(agentPath('avery'))).toMatchObject({ kind: 'agent', agentId: 'avery' });
    expect(parseDashboardPath(agentDmPath('avery', 'morgan'))).toMatchObject({
      kind: 'agent-dm',
      agentId: 'avery',
      peerId: 'morgan',
    });
    expect(parseDashboardPath(chatAgentPath('morgan'))).toMatchObject({ kind: 'chat-agent', agentId: 'morgan' });
    expect(parseDashboardPath(chatAgentDmPath('avery', 'morgan'))).toMatchObject({
      kind: 'chat-agent-dm',
      tab: 'chat',
      agentId: 'avery',
      peerId: 'morgan',
    });
    expect(parseDashboardPath(chatAgentDiscordPath('avery', '3000000000000000002'))).toMatchObject({
      kind: 'chat-agent-discord',
      tab: 'chat',
      agentId: 'avery',
      discordChannelId: '3000000000000000002',
    });
    expect(parseDashboardPath('/chat/agents/avery/discord/general')).toMatchObject({ kind: 'not-found' });
    expect(parseDashboardPath(chatGroupPath('team'))).toMatchObject({ kind: 'chat-group', groupId: 'team' });
    expect(parseDashboardPath(computerPath('c-1'))).toMatchObject({ kind: 'computer', computerId: 'c-1' });
    // Tickets: the board, the list and one ticket by its key (or number).
    expect(parseDashboardPath(ticketPath())).toMatchObject({ kind: 'tickets', tab: 'tickets' });
    expect(parseDashboardPath('/tickets/list')).toMatchObject({ kind: 'tickets-list', tab: 'tickets' });
    expect(parseDashboardPath(ticketPath('HOME-14'))).toMatchObject({ kind: 'ticket', ticketKey: 'HOME-14' });
    expect(parseDashboardPath('/tickets/HOME-x')).toMatchObject({ kind: 'not-found' });
    expect([ticketNumber('HOME-14'), ticketNumber('7'), ticketNumber('14-HOME')]).toEqual([14, 7, null]);
    // Global settings keep /settings; the organization in view has its own tab.
    expect(parseDashboardPath('/settings')).toMatchObject({ kind: 'settings', tab: 'settings' });
    expect(parseDashboardPath('/settings/knowledge')).toMatchObject({ kind: 'knowledge', tab: 'settings' });
    expect(parseDashboardPath('/organization')).toMatchObject({ kind: 'organization', tab: 'organization' });
    expect(parseDashboardPath('/organization/extra')).toMatchObject({ kind: 'not-found' });
  });
  it('gives every page of Settings an address', () => {
    expect(settingsPath()).toBe('/settings');
    expect(parseDashboardPath('/settings').settingsPage).toBeUndefined();
    for (const page of SETTINGS_PAGES)
      expect(parseDashboardPath(settingsPath(page))).toMatchObject({ tab: 'settings', settingsPage: page });
    // What lies deeper belongs to its page.
    expect(parseDashboardPath('/settings/endpoints/new')).toMatchObject({ settingsPage: 'endpoints' });
    expect(parseDashboardPath(endpointPath('e-1'))).toMatchObject({ settingsPage: 'endpoints', endpointId: 'e-1' });
    expect(parseDashboardPath('/settings/knowledge/practices/files')).toMatchObject({
      settingsPage: 'knowledge',
      knowledgeId: 'practices/files',
    });
    expect(parseDashboardPath('/settings/security/extra').kind).toBe('not-found');
  });
  it('distinguishes named editor destinations from resource IDs', () => {
    expect(parseDashboardPath('/agents/new').kind).toBe('agent-new');
    expect(parseDashboardPath('/agents/avery/edit/avatar')).toMatchObject({ kind: 'agent-edit', editorTab: 'avatar' });
    expect(parseDashboardPath('/agents/avery/edit/settings/channels/swarm/dm/morgan')).toMatchObject({
      kind: 'agent-edit',
      channelScreen: 'dm',
      peerId: 'morgan',
    });
    expect(parseDashboardPath('/chat/groups/new').kind).toBe('group-new');
    expect(parseDashboardPath('/chat/groups/team/edit').kind).toBe('group-edit');
    expect(parseDashboardPath(computerTerminalPath('c-1'))).toMatchObject({
      kind: 'computer',
      computerId: 'c-1',
      computerView: 'terminal',
    });
    expect(parseDashboardPath(computerTerminalPath('c-1', 's-9'))).toMatchObject({
      kind: 'computer',
      computerView: 'terminal',
      terminalId: 's-9',
    });
    expect(parseDashboardPath('/computers/c-1/terminal/s-9/extra').kind).toBe('not-found');
    expect(parseDashboardPath('/computers/new').kind).toBe('computer-new');
    expect(parseDashboardPath('/computers/c-1/delete').kind).toBe('computer-delete');
    expect(parseDashboardPath('/computers/c-1/settings')).toMatchObject({
      kind: 'computer-settings',
      computerId: 'c-1',
    });
    expect(parseDashboardPath('/settings/endpoints/new').kind).toBe('endpoint-new');
    expect(parseDashboardPath(endpointPath('ep1'))).toMatchObject({ kind: 'endpoint', endpointId: 'ep1' });
  });
  it('does not treat API/media paths or malformed IDs as dashboard views', () => {
    for (const value of [
      '/api/agents',
      '/computers/c-1/desktop/',
      '/agents/a%2Fb',
      '/agents/avery/other',
      '/chat/agents/avery/dm',
      '/chat/agents/avery/dm/morgan/extra',
      '/chat/groups/team/other',
      '/settings/secret',
    ]) {
      expect(parseDashboardPath(value).kind).toBe('not-found');
    }
  });
});
