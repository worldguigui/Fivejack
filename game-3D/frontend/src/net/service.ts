// 两个前端共用同源 fd-token。本页 HTTP 和已连接的 WS 始终使用同一身份。
// 切换窗口时旧版可能清掉共享键，不能把正在进行的练习切到匿名或另一账号。
export const SERVICE_ROOT = '/fj/'
const KEY = 'fd-token'
let activeToken: string | null = null

export const session = {
  token: () => activeToken,
  restore() {
    activeToken = localStorage.getItem(KEY)
    return activeToken
  },
  login(token: string) {
    localStorage.setItem(KEY, token)
    activeToken = token
  },
  end(remove: boolean) {
    if (remove && localStorage.getItem(KEY) === activeToken) localStorage.removeItem(KEY)
    activeToken = null
  },
}
