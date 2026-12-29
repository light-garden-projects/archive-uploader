import { describe, expect, it, vi } from 'vitest'
import {
  createDepictionForFile,
  findDepictableFile,
} from '../src/helpers/item-depiction'

const generator = () =>
  vi.fn(async () => ({ depictionPath: '.depictions/clip-depiction.jpg' }))

describe('createDepictionForFile', () => {
  it('uses a photo as its own image', async () => {
    const generate = generator()
    expect(await createDepictionForFile('/a', 'photos/one.JPG', generate)).toBe(
      'photos/one.JPG',
    )
    expect(generate).not.toHaveBeenCalled()
  })

  it.each(['clip.mp4', 'Recording 1.MP4', 'sub.folder/clip.mov'])(
    'generates an image for the video %s',
    async (file) => {
      const generate = generator()
      expect(await createDepictionForFile('/a', file, generate)).toBe(
        '.depictions/clip-depiction.jpg',
      )
      expect(generate).toHaveBeenCalledWith('/a', file)
    },
  )

  it.each(['song.mp3', 'notes.pdf', 'folder.mp4/noextension'])(
    'gives %s no image',
    async (file) => {
      const generate = generator()
      expect(await createDepictionForFile('/a', file, generate)).toBeNull()
      expect(generate).not.toHaveBeenCalled()
    },
  )

  it('passes on a failure to make the image', async () => {
    const generate = vi.fn().mockRejectedValue(new Error('broken video'))
    await expect(
      createDepictionForFile('/a', 'clip.mp4', generate),
    ).rejects.toThrow('broken video')
  })
})

describe('findDepictableFile', () => {
  it('picks the first photo or video', () => {
    expect(findDepictableFile(['a.mp3', 'b.MP4', 'c.jpg'])).toBe('b.MP4')
  })

  it('returns null when there is none', () => {
    expect(findDepictableFile(['a.mp3', 'b.pdf'])).toBeNull()
    expect(findDepictableFile([])).toBeNull()
  })
})
