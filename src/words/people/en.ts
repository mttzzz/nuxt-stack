import type ru from './ru.ts'

export default {
  signInFirst: 'Sign in first',
  oneself: {
    ban: 'You can’t block yourself',
    remove: 'You can’t delete yourself',
    role: 'You can’t change your own role',
    impersonate: 'You can’t sign in as yourself',
  },
  ownVisit: 'You are signed in as this person. Only they can change their name, photo and devices',
  tooMuch: 'You can’t give permissions you don’t have',
  ownersEmail: 'This email address belongs to the portal owner',
  alreadyVisiting: 'You are already signed in as someone else. Go back to your own account first',
  enterOwner: 'You can’t sign in as the portal owner',
  changeOwner: 'Only the portal owner can change their own account',
  enterSenior: 'This person has permissions you don’t have, so you can’t sign in as them',
  changeSenior: 'This person has permissions you don’t have, so you can’t change their account',
  enterThem: 'You are not allowed to sign in as this person',
  enterBanned: 'This person is blocked, so you can’t sign in as them',
  ownerEmailPinned: 'The owner’s email is set in the portal settings. Change it there',
} satisfies typeof ru
