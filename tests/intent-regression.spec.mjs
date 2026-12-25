import {test,expect} from '@playwright/test'

for(const request of ['剪掉前5秒','把前5秒静音','给前5秒加黑白效果']){
 test('Default assistant refuses ambiguous range edits without saving a shortened timeline — '+request,async({page})=>{
  await page.goto('/')
  await page.getByRole('button',{name:'打开示例工程',exact:true}).click()
  const clips=page.locator('.tl-clip')
  const duration=page.locator('.viewer-duration')
  await expect(clips).toHaveCount(9)
  await expect(duration).toContainText('00:00:12')
  await expect(page.locator('.save-state')).toHaveText('已自动保存到本机')
  await page.getByRole('button',{name:'AI 剪辑助手',exact:true}).click()
  const box=page.getByLabel('输入剪辑要求')
  await box.fill(request)
  await box.press('Enter')
  await expect(page.locator('.ai-feedback')).toContainText('无法确认时间范围和操作，未修改工程')
  await expect(page.locator('.ai-applied')).toHaveCount(0)
  await expect(clips).toHaveCount(9)
  await expect(duration).toContainText('00:00:12')
  await page.reload()
  await expect(clips).toHaveCount(9)
  await expect(duration).toContainText('00:00:12')
 })
}
