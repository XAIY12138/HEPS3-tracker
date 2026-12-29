import { prepareWrite } from './github.js?v=15'

// A short-lived, same-origin module. The main thread owns authentication,
// permissions, HTTP requests and final verification of the intended statuses.
self.onmessage = ({ data }) => {
  try {
    self.postMessage(prepareWrite(data))
  } catch (error) {
    self.postMessage({ error: error.message || '无法准备状态更改，请核对数据。' })
  }
}
