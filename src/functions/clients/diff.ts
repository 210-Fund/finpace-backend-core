import { isEqual, isArray, isObject, transform } from 'lodash';

const getChangedFields = (oldObj: any, newObj: any): any => {
  return transform(
    { ...oldObj, ...newObj },
    function (result: any, value: any, key: string) {
      const oldVal = oldObj[key];
      const newVal = newObj[key];

      if (!oldVal && !newVal) {
        return result;
      }

      if (!isEqual(oldVal, newVal)) {
        if (isArray(oldVal) && isArray(newVal)) {
          if (oldVal.length !== newVal.length) {
            result[key] = { old: oldVal, new: newVal };
          } else {
            const diff = getChangedFields(oldVal, newVal);
            if (Object.keys(diff).length) {
              result[key] = diff;
            }
          }
        } else if (isObject(oldVal) && isObject(newVal)) {
          const diff = getChangedFields(oldVal, newVal);
          if (Object.keys(diff).length) {
            result[key] = diff;
          }
        } else {
          result[key] = { old: oldVal || '', new: newVal || '' };
        }
      }
      return result;
    },
    {},
  );
};

export const getDelta = (newImage: any, oldImage: any) => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { updatedAt: newUpdatedAt, ...newItem } = newImage;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { updatedAt: oldUpdatedAt, ...oldItem } = oldImage;

  const changedFields = getChangedFields(newItem, oldItem);

  return {
    changedFields,
  };
};
