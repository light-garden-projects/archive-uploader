import { describe, expect, it } from 'vitest'
import { applyFieldRules } from '../src/config/field-rules'

const headers = [
  'name',
  'custom:dateAdded',
  'custom:isPublishable',
  'isRef_pcdm:memberOf',
]

describe('applyFieldRules', () => {
  it('fills defaults on a new row, withholding it from publication', () => {
    const row = ['Item', '', '', '']
    applyFieldRules(headers, row, 'create')
    expect(row[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(row.slice(2)).toEqual(['FALSE', './'])
  })

  it('keeps values that are already set', () => {
    const row = ['Item', '2001-02-03', 'TRUE', '#other']
    applyFieldRules(headers, row, 'create')
    expect(row).toEqual(['Item', '2001-02-03', 'TRUE', '#other'])
  })

  it('re-applies only invariants on update', () => {
    const row = ['Item', '', '', '']
    applyFieldRules(headers, row, 'update')
    expect(row).toEqual(['Item', '', '', './'])
  })

  it('leaves sheets without the governed columns alone', () => {
    const row = ['Item', '']
    applyFieldRules(['name', 'description'], row, 'create')
    expect(row).toEqual(['Item', ''])
  })

  it('derives WKT for Geometry rows only', () => {
    const geoHeaders = ['@type', '.latitude', '.longitude', 'asWKT']
    const geometry = ['Geometry', '-12.5', '130.75', '']
    const place = ['Place', '-12.5', '130.75', '']
    applyFieldRules(geoHeaders, geometry, 'update')
    applyFieldRules(geoHeaders, place, 'update')
    // WKT is longitude first.
    expect(geometry[3]).toMatch(/130\.75\s+-12\.5/)
    expect(place[3]).toBe('')
  })
})
