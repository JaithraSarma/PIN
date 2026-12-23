import { mount } from '../../utils/mount'
import { App } from './app'

mount((db) => <App db={db} />)
