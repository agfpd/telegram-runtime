import { expect, test } from 'bun:test'
import { claudeParser, codexActivityParser, createOpencodeJournalParser, renderActivity } from '../src/cli'

const thread = '01a27c43-8692-76f1-8207-d5cc4192c93c'
const parser = () => codexActivityParser('rollout-test-' + thread + '.jsonl')
const action = (id: string, type: string, extra = {}) => ({
  type: 'event_msg', payload: { type: 'item_completed', thread_id: thread, turn_id: 't',
    item: { id, type, ...extra } },
})
const call = (call_id: string, values: object) => ({
  type: 'response_item', payload: { type: 'function_call', call_id, ...values },
})
const render = (rows: any[]) => renderActivity('Work', rows.flatMap(parser()), true).split('\n').slice(1)

test('native web kinds, extensions, unknown actions; no wrapper, output or internal records', () => {
  const rows = [
    call('c', { type: 'custom_tool_call', name: 'exec', input: 'PRIVATE' }),
    ...['openPage','findInPage','search','other','new'].map(type => action('exec-'+type, 'Extension',
      { kind: 'web.search', action: { type, query: 'PRIVATE', url: 'https://private', pattern: 'PRIVATE' } })),
    action('exec-i', 'ImageView', { path: '/PRIVATE' }),
    action('exec-g', 'Extension', { kind: 'image_gen.generation', error: 'PRIVATE' }),
    action('exec-1', 'FutureOperation', { output: 'PRIVATE' }),
    action('exec-2', 'SubAgentActivity', { output: 'PRIVATE' }),
    action('exec-3', 'Extension', { kind: 'internal.trace' }),
    action('exec-4', 'Extension', { kind: 'future.plugin', arguments: 'PRIVATE' }),
    call('c', { type: 'custom_tool_call_output', output: 'PRIVATE' }),
    call('f', { type: 'future_call', input: 'PRIVATE' }),
    call('f', { type: 'future_call_output', error: 'PRIVATE' }),
    call('r', { type: 'reasoning_call' }),
    call('w', { type: 'web_search_call', action: { type: 'find_in_page', pattern: 'PRIVATE' } }),
  ]
  expect(render(rows)).toEqual([
    '▸ web.search: openPage','▸ web.search: findInPage','▸ web.search: search',
    '▸ web.search: other','▸ web.search: other','▸ ImageView','▸ image_gen.generation: failed',
    '▸ FutureOperation','▸ Action','▸ future_call: failed','▸ web.search: findInPage',
  ])
})

test('direct id amends one row even on failure, independent of nested actions', () => {
  const mcp = { server: 'apps', tool: 'run', appName: 'Video Understanding', actionName: 'get_metadata',
    arguments: { description: 'PRIVATE' }, result: { isError: true, content: 'PRIVATE' } }
  const rows = [
    call('a', { name:'sleep', namespace:'clock' }), action('a','Extension',{kind:'clock.sleep'}),
    call('b', { name:'wait_agent' }), action('b','CollabAgentToolCall',{status:'failed'}),
    call('c', { name:'run',namespace:'mcp__apps' }), action('c','McpToolCall',mcp),
    action('exec-m','McpToolCall',mcp),
    action('exec-x','McpToolCall',{server:'cua_repl',tool:'js',arguments:{title:'Checking tabs',code:'PRIVATE'}, status:'failed'}),
    action('exec-z','FileChange',{changes:{'/PRIVATE':{type:'add'}, b:{type:'delete'}, c:{type:'add'},d:{type:'PRIVATE'}}}),
    action('exec-t','CommandExecution',{command:['sh','-c','rg PRIVATE'],exit_code:2,
      parsed_cmd:[{type:'search',query:'PRIVATE'},{type:'read'},{type:'PRIVATE'}]}),
  ]
  expect(render([...rows,...rows])).toEqual([
    '▸ clock.sleep','▸ wait_agent: failed','▸ Video Understanding: get_metadata · failed',
    '▸ Video Understanding: get_metadata · failed','▸ Computer Use: Checking tabs · failed',
    '▸ FileChange: add · delete','▸ Ran rg · search · read · Shell exit 2',
  ])
})

test('Claude and OpenCode update the visible step only; no query, path, sidechain or error body', () => {
  const parse = claudeParser()
  const row = {type:'assistant',message:{content:[
    {type:'server_tool_use', id:'a', name:'search', input:{query:'PRIVATE'}},
    {type:'tool_use', id:'b',name:'Grep',input:{pattern:'PRIVATE'}},
    {type:'thinking_tool_use', id:'c',name:'PRIVATE'},
  ]}}
  const events = [row,row,{...row,isSidechain:true},{type:'assistant',message:{content:[
    {type:'server_tool_result',tool_use_id:'a',is_error:true,content:'PRIVATE'},
  ]}}].flatMap(r=>parse(r))
  expect(renderActivity('Work',events,true)).toBe('Work…\n▸ search: failed\n▸ Grep')
  const oc = createOpencodeJournalParser()
  const parts = ['pending','running','error','error'].flatMap((status,seq)=>oc.events({
    schema:1,seq,type:'message.part.updated',properties:{part:{type:'future',callID:'a',id:'x',tool:'search',
      state:{status,input:{query:'PRIVATE',filePath:'/PRIVATE'},title:'PRIVATE'}}},
  }))
  expect(renderActivity('Work',parts,true)).toBe('Work…\n▸ search: failed')
})
