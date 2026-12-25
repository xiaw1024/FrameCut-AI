import {writeFile} from 'node:fs/promises'
import {skillCatalog} from './skill-catalog.mjs'
const skills=await skillCatalog()
await writeFile(new URL('../server/edit-skills.json',import.meta.url),JSON.stringify(skills,null,2)+'\n')
