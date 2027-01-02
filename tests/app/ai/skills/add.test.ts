import { expect, test } from 'bun:test'

import { guidelinesSkill, isSkillFile, skillFromFile, skillName } from '@/app/ai/skills/add'
import { skillCatalog } from '@/app/ai/skills/catalog'
import { BUILT_IN_SKILLS } from '@/app/ai/skills/sources/builtin'
import { skillsFromUploads } from '@/app/ai/skills/sources/uploaded'

test('plain writing becomes guidelines that every chat carries whole', async () => {
  const file = new File(['Headlines are blue.\nNever use gradients.'], 'Praxis Brand_rules.md')
  const stored = await skillFromFile(file)
  expect(stored.name).toBe('praxis-brand-rules')
  const { skills, problems } = skillsFromUploads([stored])
  expect(problems).toEqual([])
  expect(skills[0]).toMatchObject({
    always: true,
    instructions: 'Headlines are blue.\nNever use gradients.'
  })
  const catalog = skillCatalog([...skills, ...BUILT_IN_SKILLS])
  expect(catalog).toContain('<guidelines name="praxis-brand-rules">\nHeadlines are blue.')
  // Not listed a second time as something to load.
  expect(catalog).not.toContain('<name>praxis-brand-rules</name>')
  expect(catalog).toContain('<name>graphic-design</name>')
})

test('a file that says it is a skill stays one, loaded when a request matches', async () => {
  const text = '---\nname: poster\ndescription: Posters.\n---\nBig type.'
  const stored = await skillFromFile(new File([text], 'SKILL.md'))
  const catalog = skillCatalog(skillsFromUploads([stored]).skills)
  expect(catalog).toContain('<name>poster</name>')
  expect(catalog).not.toContain('Big type.')
})

test('guidelines survive awkward titles, and take a bounded share of the instructions', () => {
  const { skills, problems } = skillsFromUploads([
    guidelinesSkill('Brand: "A" & B', 'x'.repeat(90_000))
  ])
  expect(problems).toEqual([])
  expect(skills[0].name).toBe('brand-a-b')
  expect(skillCatalog(skills).length).toBeLessThan(42_000)
  expect(skillName('සිංහල')).toBe('design-guidelines')
})

test('only skills and writing are taken from a drop, and empty or broken files say so', async () => {
  expect(
    ['a.md', 'b.ZIP', 'c.skill', 'd.txt'].every((name) => isSkillFile(new File([], name)))
  ).toBe(true)
  expect(['a.fig', 'b.png', 'c.forma'].some((name) => isSkillFile(new File([], name)))).toBe(false)
  await expect(skillFromFile(new File(['  '], 'a.md'))).rejects.toThrow('is empty')
  await expect(skillFromFile(new File(['no'], 'a.zip'))).rejects.toThrow('was not added')
  await expect(skillFromFile(new File(['x'.repeat(256 * 1024 + 1)], 'huge.md'))).rejects.toThrow(
    'too large'
  )
})
