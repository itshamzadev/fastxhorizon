import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Checkbox } from '@/components/ui/Input'

function Example() {
  const [checked, setChecked] = useState(false)
  return <Checkbox id="ok" label="I agree" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
}

it('ticks when the drawn box or the text is clicked', () => {
  const { container } = render(<Example />)
  const input = screen.getByLabelText<HTMLInputElement>('I agree')
  fireEvent.click(container.querySelector('.checkbox__box')!)
  expect(input.checked).toBe(true)
  fireEvent.click(screen.getByText('I agree'))
  expect(input.checked).toBe(false)
})
