import {useEffect, useMemo} from "react";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage
} from "@/shared/ui/kit/form.tsx";
import {Button} from "@/shared/ui/kit/button.tsx";
import * as z from "zod";
import {type Resolver, useForm, useWatch} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {Input} from "@/shared/ui/kit/input.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent, DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/shared/ui/kit/dialog.tsx";
import {Switch} from "@/shared/ui/kit/switch.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/shared/ui/kit/select.tsx";
import useAppConfigModifyStore from "@/shared/storage/appConfig-modify-store.ts";
import {useUserStoreValue} from "@/shared/storage/user-store.ts";
import type {AppConfig} from "@/shared/model/types.ts";
import {useI18n} from "@/shared/i18n/use-i18n.ts";

type Translate = (key: string, params?: Record<string, string | number>) => string;

function makeFormSchema(t: Translate) {
  return z.object({
    defaultUserId: z.coerce.number(t("appconfig.userWhole")),
    daysForCleanRssItems: z
    .coerce
    .number(t("appconfig.cleanWhole"))
    .positive(t("appconfig.cleanPositive"))
    .min(2, {
      message: t("appconfig.cleanGreater"),
    }).max(10, {
      message: t("appconfig.cleanLess")
    }),
    daysForSetRead: z
    .coerce
    .number(t("appconfig.setReadWhole"))
    .positive(t("appconfig.setReadPositive"))
    .min(2, {
      message: t("appconfig.setReadGreater"),
    }).max(10, {
      message: t("appconfig.setReadLess")
    }),
    isSetClickedRssToRead: z.boolean()
  }).superRefine((schema, ctx) => {
        // Сообщение содержит фактические значения (DEF-34): раньше в текст
        // попадали только имена полей payload.
        if (!(schema.daysForSetRead < schema.daysForCleanRssItems)) {
          ctx.addIssue({
            code: "custom",
            path: ["daysForSetRead"],
            message: t("appconfig.setReadLessThanClean", {
              setRead: schema.daysForSetRead,
              clean: schema.daysForCleanRssItems,
              setReadLabel: t("appconfig.setReadLabel"),
              cleanLabel: t("appconfig.cleanLabel"),
            }),
          });
        }
  });
}

export const AppConfigModify = () => {
  const { open, title, description, cancelLabel, actionLabel, onAction, closeAppConfigModify, appConfig } = useAppConfigModifyStore();
  const { t } = useI18n();
  // Non-suspense чтение: упавший GET /user/find не должен ронять диалог
  // (та же причина, что у селектора в шапке — DEF-35).
  const { value: users } = useUserStoreValue((state) => state.getUser);

  const formSchema = useMemo(() => makeFormSchema(t), [t]);

  type AppConfigFormValues = z.output<typeof formSchema>;

  const form = useForm<AppConfigFormValues>({
    resolver: zodResolver(formSchema) as Resolver<AppConfigFormValues, unknown, AppConfigFormValues>,
    // Ошибки видны на изменение, а не только после клика по submit (DEF-34):
    // кнопка отправки при невалидных данных disabled, и пользователю нужно
    // видеть, почему она нажата нельзя.
    mode: "all",
    defaultValues: {
      defaultUserId: appConfig?.appConfigPayload?.defaultUserId ?? 0,
      daysForCleanRssItems: appConfig?.appConfigPayload?.daysForCleanRssItems ?? 4,
      daysForSetRead: appConfig?.appConfigPayload?.daysForSetRead ?? 1,
      isSetClickedRssToRead: appConfig?.appConfigPayload?.isSetClickedRssToRead ?? true,
    },
  });

  // Disabled кнопки считается из ТЕКУЩИХ значений (safeParse), а не из
  // formState.isValid: после form.reset() последний может остаться устаревшим
  // (isValid обновляется только когда резолвер реально запускался).
  const values = useWatch({control: form.control});
  const isValid = useMemo(() => formSchema.safeParse(values).success, [values, formSchema]);

  function onSubmit(values: AppConfigFormValues) {
    const newAppConfig: AppConfig = {
      id: appConfig?.id ?? 0,
      appConfigPayload: {
        defaultUserId: values.defaultUserId,
        daysForCleanRssItems: values.daysForCleanRssItems,
        daysForSetRead: values.daysForSetRead,
        isSetClickedRssToRead: values.isSetClickedRssToRead,
      }
    };
    onAction(newAppConfig);
    form.reset();
    closeAppConfigModify();
  }

  useEffect(() => {
    if (!open) {
      form.clearErrors();
      return;
    }
    form.reset({
      defaultUserId: appConfig?.appConfigPayload?.defaultUserId ?? 0,
      daysForCleanRssItems: appConfig?.appConfigPayload?.daysForCleanRssItems ?? 4,
      daysForSetRead: appConfig?.appConfigPayload?.daysForSetRead ?? 1,
      isSetClickedRssToRead: appConfig?.appConfigPayload?.isSetClickedRssToRead ?? true,
    });
  }, [open, appConfig, form]);

  return (
      <Dialog open={open} onOpenChange={closeAppConfigModify}>
        <DialogContent className="sm:max-w-[425px]">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
              <DialogHeader>
                <DialogTitle>{title}</DialogTitle>
                <DialogDescription>{description}</DialogDescription>
              </DialogHeader>

              <FormField
                  control={form.control}
                  name="defaultUserId"
                  render={({field}) => (
                      <FormItem>
                        <FormLabel>{t("appconfig.userLabel")}</FormLabel>
                        <FormControl>
                          <Select
                              value={String(field.value)}
                              onValueChange={field.onChange}
                          >
                            <SelectTrigger className="w-full" aria-label={t("appconfig.userLabel")}>
                              <SelectValue placeholder={t("appconfig.userLabel")}/>
                            </SelectTrigger>
                            <SelectContent>
                              {(users ?? []).map((u) => (
                                  <SelectItem key={u.id} value={u.id.toString()}>{u.id} · {u.userName}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </FormControl>
                        <FormDescription>
                          {t("appconfig.userDesc")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />
              <FormField
                  control={form.control}
                  name="daysForCleanRssItems"
                  render={({field}) => (
                      <FormItem>
                        <FormLabel>{t("appconfig.cleanLabel")}</FormLabel>
                        <FormControl>
                          <Input placeholder={t("appconfig.cleanPlaceholder")} {...field} />
                        </FormControl>
                        <FormDescription>
                          {t("appconfig.enterCleanDays")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />
              <FormField
                  control={form.control}
                  name="daysForSetRead"
                  render={({field}) => (
                      <FormItem>
                        <FormLabel>{t("appconfig.setReadLabel")}</FormLabel>
                        <FormControl>
                          <Input placeholder={t("appconfig.setReadPlaceholder")} {...field} />
                        </FormControl>
                        <FormDescription>
                          {t("appconfig.enterSetReadDays")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />
              <FormField
                  control={form.control}
                  name="isSetClickedRssToRead"
                  render={({field, fieldState}) => (
                      <FormItem>
                        <FormLabel>{t("appconfig.setClickedLabel")}</FormLabel>
                        <FormControl>
                          <Switch
                              id="isSetClickedRssToRead"
                              name={field.name}
                              checked={field.value}
                              onCheckedChange={field.onChange}
                              aria-invalid={fieldState.invalid}
                          />
                        </FormControl>
                        <FormDescription>
                          {t("appconfig.setClickedDesc")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline">{cancelLabel}</Button>
                </DialogClose>
                <Button type="submit" disabled={!isValid}>{actionLabel}</Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
  )
}