import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdir } from 'node:fs/promises'

const screens = process.env.QUIZ_CAPTURE_SCREENSHOTS === 'true'
const url = '/#/'
async function evidence(page,file) {
  if (!screens) return
  await mkdir('docs/screenshots', { recursive: true })
  await page.screenshot({ path: 'docs/screenshots/' + file })
}
async function signIn(page, name, route = url) {
  await page.goto(new URL(route, process.env.QUIZ_TEST_BASE_URL).toString())
  await page.getByRole('button',{ name }).click()
}
async function accessibility(page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
  expect(result.violations.map(item => ({ id:item.id, selectors:item.nodes.map(node=>node.target) }))).toEqual([])
}

test('mobile Daily Five restores saved answers on slow refresh and confirms submission', async ({ browser }) => {
  const mobile = await browser.newContext({ viewport:{ width:390,height:844 }, isMobile:true, hasTouch:true, deviceScaleFactor:1 })
  try {
    const page = await mobile.newPage()
    const cdp = await mobile.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions',{ offline:false, latency:150, downloadThroughput:200000, uploadThroughput:90000, connectionType:'cellular3g' })
    await signIn(page,'Anika · Player')
    await page.getByRole('link',{ name:'View round' }).click()
    await expect(page.getByRole('heading',{ name:'The Daily Register' })).toBeVisible()
    const film = page.getByRole('textbox',{ name:/^Film/ })
    await film.focus()
    await page.keyboard.type('Manthan')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('textbox',{name:/Dairy brand/})).toBeFocused()
    await page.keyboard.type('Amul')
    await expect(page.getByRole('status').filter({ hasText:'Draft saved' })).toBeVisible()
    const scroll = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, viewport: innerWidth }))
    expect(scroll.scroll).toBeLessThanOrEqual(scroll.viewport)
    await accessibility(page)
    await page.getByRole('textbox',{name:/Dairy brand/}).scrollIntoViewIfNeeded()
    await evidence(page,'mobile-play.png')
    await page.reload()
    await expect(film).toHaveValue('Manthan')
    for (const [question, first, second] of [[2,'C. V. Raman','Mediterranean'],[3,'Duckworth-Lewis Method','Miandad'],[4,'Georgia','Qvevri'],[5,'Dabba','Irrfan']]) {
      await page.getByRole('button',{ name:`Question ${question}`, exact: true }).click()
      const fields = page.locator('.question-panel').getByRole('textbox')
      await fields.nth(0).fill(first)
      await fields.nth(1).fill(second)
    }
    await expect(page.getByRole('status').filter({ hasText:'Draft saved' })).toBeVisible()
    await page.getByRole('button',{ name:'Submit round' }).click()
    await expect(page.getByText('Submission confirmed.',{ exact:true })).toBeVisible()
    await page.reload()
    await expect(page.getByText('Submission confirmed.',{ exact:true })).toBeVisible()
    await expect(page.getByText('Bookmark question')).toHaveCount(0)
  } finally { await mobile.close() }
})

test('editorial desktop displays rubric and evidence side by side', async ({ page }) => {
  await page.setViewportSize({ width:1440,height:1000 })
  await signIn(page,'Meera · Admin','/#/editor')
  await page.getByRole('button',{ name:/half a million people each put/ }).click()
  await expect(page.getByRole('textbox',{ name:'Canonical answer' }).first()).toHaveValue('Manthan')
  await expect(page.getByRole('textbox',{ name:'Source URL' }).first()).toHaveValue(/festival-cannes/)
  await accessibility(page)
  await evidence(page,'editorial-review.png')
  await page.getByRole('link',{name:'AI Studio'}).click()
  await expect(page.getByText('mock',{ exact:true })).toBeVisible()
  await page.getByRole('textbox',{name:'Topic', exact:true}).fill('Sound in popular cinema')
  await page.getByRole('spinbutton',{name:'Questions', exact:true}).fill('1')
  await page.getByRole('button',{name:'Generate draft pack'}).click()
  await expect(page.getByRole('status').filter({hasText:'1 draft questions saved'})).toBeVisible()
  await page.getByRole('link',{name:'Open question bank'}).click()
  await page.getByRole('button',{name:/Rehearsal item 1.*Sound in popular cinema/}).click()
  await expect(page.getByText(/Evidence required/)).toBeVisible()
})

test('two players and a host share the live event, reconnect and see a clean projector reveal', async ({ browser }) => {
  const hostContext = await browser.newContext({ viewport:{ width:1420,height:1024 } })
  const playerContext = await browser.newContext({ viewport:{ width:430,height:900 } })
  const otherContext = await browser.newContext({ viewport:{ width:1200,height:800 } })
  try {
    const host = await hostContext.newPage()
    const player = await playerContext.newPage()
    const other = await otherContext.newPage()
    await signIn(host,'Dev · Host','/#/live')
    await host.getByRole('textbox',{ name:'Room title' }).fill('Friday Matinee')
    await host.getByRole('combobox',{ name:'Question pack' }).selectOption({ label:'The matinee round' })
    await host.getByRole('button',{ name:'Create room' }).click()
    const code = await host.locator('.host-controls strong').innerText()
    await Promise.all([signIn(player,'Anika · Player','/#/live'),signIn(other,'Rohan · Player','/#/live')])
    for (const page of [player, other]) {
      await page.getByRole('textbox',{ name:'Room code' }).fill(code)
      await page.getByRole('button',{ name:'Join room' }).click()
      await expect(page.getByRole('heading',{ name:'Friday Matinee' })).toBeVisible()
    }
    await expect(host.getByText('2 participants')).toBeVisible()
    await host.getByRole('button',{name:'Open question'}).click()
    await player.getByRole('textbox',{name:/^Film/}).fill('DDLJ')
    await player.getByRole('textbox',{name:/^Cinema/}).fill('Maratha Mandir')
    await player.getByRole('button',{name:'Submit answer'}).click()
    await expect(player.getByText('Answer confirmed.',{exact:true})).toBeVisible()
    await playerContext.setOffline(true)
    await expect(player.getByRole('status').filter({hasText:/Offline|Reconnect pending/})).toBeVisible()
    await playerContext.setOffline(false)
    await player.reload()
    await expect(player.getByText('Answer confirmed.',{exact:true})).toBeVisible()
    await expect(player.getByRole('textbox',{name:/^Film/})).toHaveValue('DDLJ')
    await accessibility(host)
    await evidence(host,'host-console.png')
    const [screen] = await Promise.all([hostContext.waitForEvent('page'),host.getByRole('link',{name:'Open projector'}).click()])
    await screen.setViewportSize({width:1600,height:900})
    const hostChoice = screen.getByRole('button',{name:'Dev · Host'})
    await hostChoice.click()
    await expect(screen.getByText(/Mumbai cinema moved/)).toBeVisible()
    await expect(screen.getByText(/DDLJ/)).toHaveCount(0)
    await host.getByRole('button',{name:'Lock answers'}).click()
    await host.getByRole('button',{name:'Reveal answer'}).click()
    await expect(screen.getByRole('heading',{name:/Dilwale Dulhania Le Jayenge/})).toBeVisible()
    await expect(screen.getByText(/outlasted a schedule change/)).toBeInViewport()
    await expect(screen.getByText('Anika',{exact:true})).toHaveCount(0)
    await accessibility(screen)
    await evidence(screen,'projector-reveal.png')
    await host.getByRole('combobox',{name:/^Transfer hosting to/}).selectOption({label:'Rohan'})
    await host.getByRole('button',{name:'Transfer hosting'}).click()
    await expect(other.getByRole('heading',{name:'Room controls'})).toBeVisible()
    for (const position of [2,3]) {
      await other.getByRole('button',{name:'Open question'}).click()
      await expect(player.getByText(new RegExp(`Question ${position} of 3`))).toBeVisible()
      await other.getByRole('button',{name:'Lock answers'}).click()
      await other.getByRole('button',{name:'Reveal answer'}).click()
    }
    await other.getByRole('button',{name:'End session'}).click()
    await expect(player.getByRole('heading',{name:'Final results'})).toBeVisible()
    await expect(other.getByRole('button',{name:'Export results (CSV)'})).toBeVisible()
  } finally { await Promise.all([hostContext.close(),playerContext.close(),otherContext.close()]) }
})
