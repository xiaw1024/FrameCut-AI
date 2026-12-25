// The standalone server ships without src/ or TypeScript. Export only public
// parameter types, help and built-in names. Browser validation stays mandatory.
import {writeFile} from 'node:fs/promises'
import {timelineMcpFields,timelineContract} from '../src/ai-timeline-tools.ts'
import {visualMcpFields,visualCatalog,visualContract} from '../src/ai-visual-tools.ts'
const schema={fields:{...timelineMcpFields,...visualMcpFields},guide:[timelineContract,visualContract],catalog:visualCatalog}
await writeFile(new URL('../server/edit-schema.json',import.meta.url),JSON.stringify(schema,null,2)+'\n')
