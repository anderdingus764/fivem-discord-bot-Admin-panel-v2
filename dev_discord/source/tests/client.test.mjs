import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { lua, lauxlib, lualib, to_luastring, to_jsstring } = createRequire(import.meta.url)('fengari');
const main = readFileSync(new URL('../../client/main.lua', import.meta.url), 'utf8');

const mocks = `
  handlers, commands, sent, shown, menus, chat, dialogs = {}, {}, {}, {}, {}, {}, {}
  oxState, answer = 'started', nil
  function GetResourceState() return oxState end
  function RegisterNetEvent(name, fn) handlers[name] = fn end
  function RegisterCommand(name, fn) commands[name] = fn end
  function TriggerServerEvent(name, data) sent[#sent + 1] = { name = name, data = data } end
  function TriggerEvent(name, data) if name == 'chat:addMessage' then chat[#chat + 1] = data.args[2] end end
  function CreateThread(fn) fn() end
  function Wait() end
  function NetworkIsSessionStarted() return true end
  exports = { ox_lib = {
    notify = function(_, d) shown[#shown + 1] = d end,
    inputDialog = function(_, title, rows) dialogs[#dialogs + 1] = { title = title, rows = rows } return answer end,
    registerContext = function(_, m) menus[m.id] = m end,
    showContext = function(_, id) assert(menus[id], 'unknown menu ' .. id) current = id end,
  } }
  function find(menu, title) for _, o in ipairs(menus[menu].options) do if o.title == title then return o end end end
  function data(kind, payload) handlers['dev_discord:report:data'](kind, payload) end
  function last() return sent[#sent] end
`;

const scenario = `
  assert(sent[1].name == 'dev_discord:ready', 'ready')
  commands.report()
  assert(last().name == 'dev_discord:report:categories')
  answer = { 'Bug', 'The door is stuck', nil }
  data('categories', { 'Cheating', 'Bug' })
  assert(#dialogs == 1 and #dialogs[1].rows[1].options == 2)
  assert(last().name == 'dev_discord:report:create' and last().data.category == 'Bug' and last().data.involved == '')
  answer = nil
  local before = #sent
  commands.report()
  assert(#dialogs == 2 and #sent == before, 'cancelling sends nothing')
  data('created', { id = 7 })
  assert(shown[1].description:find('7') and shown[1].type == 'success')

  local report = { id = 7, reporter = 'A', category = 'Bug', description = 'd', involved = '3', status = 'open', claimedBy = '', resolution = '', messages = { { staff = true, author = 'S', body = 'hi' }, { staff = false, author = 'A', body = 'yo' } } }
  commands.myreports()
  assert(last().name == 'dev_discord:report:mine')
  data('mine', {})
  assert(shown[2].description:find('not sent any'))
  data('mine', { report })
  assert(current == 'dev_discord_mine')
  menus.dev_discord_mine.options[1].onSelect()
  assert(current == 'dev_discord_mine_one' and #menus.dev_discord_mine_one.options == 5)
  answer = { 'more info' }
  find('dev_discord_mine_one', 'Reply').onSelect()
  assert(last().name == 'dev_discord:report:say' and last().data.id == 7 and last().data.text == 'more info')

  commands.reports()
  assert(last().name == 'dev_discord:report:queue')
  data('queue', { report })
  menus.dev_discord_queue.options[1].onSelect()
  find('dev_discord_queue_one', 'Claim').onSelect()
  assert(last().data.action == 'claim' and last().data.text == nil)
  find('dev_discord_queue_one', 'Reply to player').onSelect()
  assert(last().data.action == 'reply')
  find('dev_discord_queue_one', 'Resolve').onSelect()
  assert(last().data.action == 'resolve' and last().data.id == 7)
  report.status = 'claimed'
  data('queue', { report })
  menus.dev_discord_queue.options[1].onSelect()
  assert(not find('dev_discord_queue_one', 'Claim'))
  report.status = 'resolved'; report.resolution = 'ok'
  data('mine', { report })
  menus.dev_discord_mine.options[1].onSelect()
  assert(not find('dev_discord_mine_one', 'Reply') and find('dev_discord_mine_one', 'Resolution'))

  oxState = 'missing'
  before = #sent
  handlers['dev_discord:notify']({ title = 'T', message = 'plain' })
  assert(chat[1] == 'plain')
  commands.report()
  assert(chat[2]:find('ox_lib') and #sent == before)
  handlers['dev_discord:notify']('junk')
  handlers['dev_discord:notify']({ title = 5 })
  assert(#chat == 2)
`;

test('client menus, replies and the fallback without ox_lib', () => {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  for (const [name, code] of [['mocks', mocks], ['client/main.lua', main], ['scenario', scenario]]) {
    const status = lauxlib.luaL_loadbuffer(L, to_luastring(code), null, to_luastring(`@${name}`)) || lua.lua_pcall(L, 0, 0, 0);
    assert.equal(status, lua.LUA_OK, status ? to_jsstring(lua.lua_tostring(L, -1)) : '');
  }
});
