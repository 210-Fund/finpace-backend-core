import { ChangeLevel, notify, sendMessageToEventBridge, triggerZapier } from '../../libs/pub';

export const createNotifications = async ({ originalItem, updatedItem }) => {
  console.info('starting create notifications');

  const { id, firmId, formTitle, templateId, isSigningEvent, advisorId, clientId } = originalItem;
  const formStatusChanged = originalItem.status !== updatedItem.status;

  // save a copy of the original submission, and updated submission and remove it from the item
  // we don't want to send the entire submission in the notification
  const updatedSubmission = updatedItem.submission;

  // remove the submission from the item
  delete originalItem.submission;
  delete updatedItem.submission;

  if (updatedItem.currentReviewerRole && originalItem.currentReviewerRole !== updatedItem.currentReviewerRole) {
    // just a confirmation logger, at this stage, updatedItem.status can be [sent], and originalItem.status can be [draft, sent]
    console.log('currentReviewerRole changed', originalItem.currentReviewerRole, updatedItem.currentReviewerRole);
    console.info('form status changed along with currentReviewerRole', originalItem.status, updatedItem.status);
    // it means, form has been assigned to a new reviewer
    await notify({
      notificationType: 'FORM_ASSIGNED',
      payload: { form: updatedItem, templateTitle: formTitle, templateId, isSigningEvent },
      firmId,
      clientId,
      advisorId,
      changeLevel: updatedItem.currentReviewerRole === 'advisor' ? ChangeLevel.Advisor : ChangeLevel.Client,
      sourceFunction: 'create-reviewer-notifications',
    });
  } else if (formStatusChanged) {
    // If the form status has changed, create the same notification for all the watchers
    // can only be completed, or cancelled. sent is handled above
    console.info('form status changed', originalItem.status, updatedItem.status);
    await notify({
      notificationType: `FORM_${updatedItem.status.toUpperCase()}`,
      payload: { form: updatedItem, templateTitle: formTitle, templateId, isSigningEvent },
      firmId,
      clientId,
      advisorId,
      changeLevel: ChangeLevel.Advisor,
      sourceFunction: 'create-form-notifications',
    });

    if (updatedItem.status === 'completed') {
      await Promise.all([
        triggerZapier({
          firmId,
          advisorId,
          type: 'form_completed',
          payload: { ...updatedItem, templateId, submission: updatedSubmission?.[`${templateId}::0`] || {} },
        }),
        sendMessageToEventBridge({
          detail: {
            firmId,
            formId: id,
            clientId,
            advisorId,
            templateId,
          },
          detailType: 'Post Form Completion Processing',
          source: 'create-form-notifications',
        }),
      ]);
    }
  }
};
