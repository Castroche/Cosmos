// Run with playwright-cli run-code --filename=scripts/terminal-browser-check.js.
// The only write is an isolated synthetic snapshot on the local preview instance.
async (page) => {
  const origin = 'http://127.0.0.1:18080'
  const unexpected = []
  const onRequest = (request) => {
    const url = new URL(request.url())
    if (url.origin === origin && url.pathname.startsWith('/api/')) {
      if (!url.pathname.startsWith('/api/terminal/') ||
          (request.method() !== 'GET' && url.pathname !== '/api/terminal/snapshots')) {
        unexpected.push(request.method() + ' ' + url.pathname)
      }
    }
  }
  const onError = (error) => unexpected.push(error.message)
  page.on('request', onRequest)
  page.on('pageerror', onError)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const visible = (locator) => locator.waitFor({state:'visible',timeout:12000})
  const input = (name) => page.getByRole('spinbutton',{name})
  try {
    await page.setViewportSize({width:1600,height:1000})
    await page.goto(origin+'/?replay=1&coin=BTC&desk=trade')
    await visible(button('Place paper order'))
    await visible(page.getByText('106,502.08',{exact:true}).first())
    await input('Quantity').fill('0.01')
    await input('Stop loss').fill('106500')
    await input('Take profit').fill('106600')
    await button('Place paper order').click()
    await visible(button('Positions (1)'))
    await button('Next hour').click()
    await button('Executions (1)').click()
    await visible(page.getByText('9,998.91 USDT',{exact:true}))
    await page.keyboard.press('Control+k')
    await page.getByRole('textbox',{name:'Find instrument or workspace'}).fill('SOL')
    await page.keyboard.press('Enter')
    await visible(input('Quantity · SOL'))
    await button('Markets').click()
    await visible(page.getByRole('heading',{name:/Perpetuals/}))
    await button('Research').click()
    await button('Compile current evidence').click()
    await visible(page.getByRole('link',{name:/Download brief/}))
    await button('Quant Lab').click()
    await button('Save Parquet snapshot').click()
    await visible(button('Frozen inputs'))
    await button('Apply 24H').click()
    await visible(page.getByText(/Prior · 12 bars/))
    const run = page.getByRole('link',{name:/Export run/})
    const payload = JSON.parse(decodeURIComponent((await run.getAttribute('href')).split(',')[1]))
    if (!payload.replay || !payload.snapshot || payload.lookback!==24 || payload.test.bars!==91) {
      throw Error('Unexpected frozen study')
    }
    const download=page.waitForEvent('download')
    await run.click()
    if((await download).suggestedFilename()!=='SOL-study.json') throw Error('Unexpected export')
    await page.reload()
    const picker = page.getByRole('combobox',{name:'Study data'})
    await picker.selectOption(payload.snapshot)
    await visible(button('Frozen inputs'))
    const restored = JSON.parse(decodeURIComponent((await run.getAttribute('href')).split(',')[1]))
    if(restored.dataset!==payload.dataset || restored.snapshot!==payload.snapshot) throw Error('Snapshot changed')
    for(const name of ['Portfolio','Risk','System']){
      await button(name).click()
      await visible(page.getByRole('heading',{level:1,name:new RegExp(name)}))
    }
    await page.setViewportSize({width:390,height:844})
    await button('Trade').click()
    await visible(button('Place paper order'))
    if (await page.locator('.cx').evaluate(el=>el.scrollWidth>el.clientWidth+1)) throw Error('Horizontal overflow')
    if(unexpected.length) throw Error(unexpected.join(', '))
    return {pages:7, paperExit:true, snapshot:payload.snapshot, replayIsolation:true, mobile:true}
  } finally {
    page.off('request',onRequest)
    page.off('pageerror',onError)
  }
}
