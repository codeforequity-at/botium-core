const path = require('path')
const fs = require('fs')
const XLSX = require('xlsx')
const assert = require('chai').assert
const BotDriver = require('../..').BotDriver
const Capabilities = require('../..').Capabilities
const Constants = require('../../src/scripting/Constants')

const SAMPLE = path.resolve(__dirname, '../compiler/convos/xlsx/convos_uservariables.xlsx')

// scripted bot: answers the request text it knows about, echoes everything else
const scriptedBot = (answers) => ({ queueBotSays }) => ({
  UserSays (msg) {
    queueBotSays({
      sender: 'bot',
      sourceData: msg.sourceData || { request: msg.messageText },
      messageText: answers[msg.messageText] || msg.messageText
    })
  }
})

const buildWorkbook = (sheets) => {
  const wb = XLSX.utils.book_new()
  Object.entries(sheets).forEach(([name, rows]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name))
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })
}

const buildCompiler = (caps = {}, container = {}) => new BotDriver({
  [Capabilities.PROJECTNAME]: 'scripting.xlsxUserVariables',
  [Capabilities.CONTAINERMODE]: scriptedBot(container),
  [Capabilities.SCRIPTING_ENABLE_MEMORY]: true,
  [Capabilities.SCRIPTING_XLSX_HASHEADERS]: true,
  ...caps
})

describe('scripting.xlsxUserVariables', function () {
  describe('compile', function () {
    beforeEach(function () {
      this.compiler = buildCompiler().BuildCompiler()
      const { convos, pconvos } = this.compiler.ReadScriptFromBuffer(fs.readFileSync(SAMPLE), Constants.SCRIPTING_FORMAT_XSLX, [Constants.SCRIPTING_TYPE_PCONVO, Constants.SCRIPTING_TYPE_CONVO])
      this.convos = convos
      this.pconvos = pconvos
    })

    it('reads the variables of every convo', function () {
      const byName = (name) => this.convos.find(c => c.header.name === name)
      assert.lengthOf(this.convos, 4)
      assert.deepEqual(byName('Claim status').header.convoUserVariables, [{ name: 'memberId', value: 'M-1001' }, { name: 'planType', value: 'PPO' }])
      assert.deepEqual(byName('Find doctor').header.convoUserVariables, [{ name: 'memberId', value: 'M-2002' }, { name: 'planType', value: 'HMO' }, { name: 'city', value: 'Austin' }])
      assert.deepEqual(byName('Refill prescription').header.convoUserVariables, [{ name: 'memberId', value: 'M-3003' }, { name: 'medication', value: 'Metformin' }, { name: 'pharmacy', value: 'CVS Main St' }])
    })

    it('reads the variables of every partial convo', function () {
      const byName = (name) => this.pconvos.find(c => c.header.name === name)
      assert.lengthOf(this.pconvos, 2)
      assert.deepEqual(byName('LOGIN').header.convoUserVariables, [{ name: 'memberId', value: 'M-0000' }])
      assert.deepEqual(byName('VERIFY_DOB').header.convoUserVariables, [{ name: 'dob', value: '1980-05-17' }, { name: 'firstName', value: 'Alex' }])
    })

    it('keeps convos without variables unchanged', function () {
      assert.isUndefined(this.convos.find(c => c.header.name === 'Greeting only').header.convoUserVariables)
    })

    it('does not mix up convo and partial convo variables', function () {
      assert.isUndefined(this.convos.find(c => c.header.name === 'LOGIN'))
      assert.notDeepEqual(this.pconvos.find(c => c.header.name === 'LOGIN').header.convoUserVariables, this.convos[0].header.convoUserVariables)
    })
  })

  describe('workbook without UserVariables sheet', function () {
    it('compiles as before', function () {
      const buffer = buildWorkbook({
        Convos: [['Name', 'me', 'bot'], ['Hello', 'Hi', ''], ['', '', 'Hello']]
      })
      const { convos } = buildCompiler().BuildCompiler().ReadScriptFromBuffer(buffer, Constants.SCRIPTING_FORMAT_XSLX, Constants.SCRIPTING_TYPE_CONVO)
      assert.lengthOf(convos, 1)
      assert.isUndefined(convos[0].header.convoUserVariables)
    })
  })

  describe('invalid UserVariables sheet', function () {
    const compile = (rows) => {
      const buffer = buildWorkbook({
        Convos: [['Name', 'me', 'bot'], ['Hello', 'Hi', ''], ['', '', 'Hello']],
        UserVariables: rows
      })
      return buildCompiler().BuildCompiler().ReadScriptFromBuffer(buffer, Constants.SCRIPTING_FORMAT_XSLX, Constants.SCRIPTING_TYPE_CONVO)
    }

    it('rejects an unknown type', function () {
      assert.throws(() => compile([['type', 'name', 'variable', 'value'], ['step', 'Hello', 'a', '1']]), 'has to be "convo" or "partial"')
    })

    it('rejects a missing variable name', function () {
      assert.throws(() => compile([['type', 'name', 'variable', 'value'], ['convo', 'Hello', '', '1']]), 'Column "variable" is empty')
    })

    it('rejects a variable given twice for the same convo', function () {
      assert.throws(() => compile([['type', 'name', 'variable', 'value'], ['convo', 'Hello', 'a', '1'], ['convo', 'Hello', 'a', '2']]), 'more than once')
    })

    it('uses the sheet names from SCRIPTING_XLSX_SHEETNAMES_USER_VARIABLES', function () {
      const buffer = buildWorkbook({
        Convos: [['Name', 'me', 'bot'], ['Hello', 'Hi', ''], ['', '', 'Hello']],
        Params: [['type', 'name', 'variable', 'value'], ['convo', 'Hello', 'a', '1']]
      })
      const compiler = buildCompiler({ [Capabilities.SCRIPTING_XLSX_SHEETNAMES_USER_VARIABLES]: 'Params' }).BuildCompiler()
      const { convos } = compiler.ReadScriptFromBuffer(buffer, Constants.SCRIPTING_FORMAT_XSLX, Constants.SCRIPTING_TYPE_CONVO)
      assert.deepEqual(convos[0].header.convoUserVariables, [{ name: 'a', value: '1' }])
    })
  })

  describe('run against a scripted bot', function () {
    it('can use the compiled variables as scripting memory', async function () {
      const answers = {
        'I want to log in': 'Please enter your member id',
        'my id is M-1001': 'Thanks, you are logged in',
        'Where is my claim?': 'Claim for M-1001 is in review',
        'What is my plan?': 'Your plan is PPO'
      }
      const driver = buildCompiler({}, answers)
      const compiler = driver.BuildCompiler()
      const container = await driver.Build()
      try {
        compiler.ReadScript(path.dirname(SAMPLE), path.basename(SAMPLE))
        compiler.ExpandConvos()
        const convo = compiler.convos.find(c => c.header.name === 'Claim status')

        // what a runner has to do: variables become SET_SCRIPTING_MEMORY hooks in front of the convo
        const variables = Object.assign({}, ...compiler.partialConvos.LOGIN.header.convoUserVariables.map(v => ({ [v.name]: v.value })), ...convo.header.convoUserVariables.map(v => ({ [v.name]: v.value })))
        convo.beginLogicHook = Object.entries(variables).map(([name, value]) => ({ name: 'SET_SCRIPTING_MEMORY', args: [name, value] }))

        await container.Start()
        const transcript = await convo.Run(container)
        await container.Stop()
        assert.equal(transcript.scriptingMemory.$memberId, 'M-1001')
        assert.equal(transcript.scriptingMemory.$planType, 'PPO')
      } finally {
        await container.Clean()
      }
    })
  })
})
