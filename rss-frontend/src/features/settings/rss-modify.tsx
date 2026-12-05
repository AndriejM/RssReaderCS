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
import {useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {Input} from "@/shared/ui/kit/input.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent, DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/kit/dialog.tsx";
import { v4 as uuidv4 } from 'uuid';
import useRssModifyStore from "@/shared/storage/rss-modify-store.ts";
import {useEffect, useMemo} from "react";
import type {RssConfig} from "@/shared/model/types.ts";
import {useI18n} from "@/shared/i18n/use-i18n.ts";

// DEF-78: Spring's CronExpression требует ровно 6 полей (секунда минута час день месяц
// день-недели), опционально 7-е (год). Старый regex считал «повторы» (поле + необязательный
// пробел) — это НЕ надёжный счётчик полей: необязательный пробел позволяет расщеплять
// многоразрядные поля (`*/15` → `*/1` + `5`, `32` → `3` + `2`), поэтому 5-полевой cron
// проходил как 6–7 «полей» и уходил в планировщик, который его отвергал (INVALID_SCHEDULE).
// Честная проверка: разбить по пробелам, потребовать 6–7 полей, каждое — по прежней грамматике.
const CRON_FIELD_PATTERN =
  /^(?:(?:\d+,)+\d+|\d+(?:\/|-|#)\d+|\d+L?|\*(?:\/\d+)?|L(?:-\d+)?|\?|[A-Z]{3}(?:-[A-Z]{3})?)$/;

function isValidCronExpression(value: string) {
  const fields = value.trim().split(/\s+/).filter(Boolean);
  return (
    fields.length >= 6 &&
    fields.length <= 7 &&
    fields.every((field) => CRON_FIELD_PATTERN.test(field))
  );
}

function toOptionalInt(value?: string) {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function makeFormSchema(t: (key: string) => string) {
  const optionalPositiveInt = z.union([
    z.literal(""),
    z.string().regex(/^\d+$/).refine((value) => Number(value) > 0, {
      message: t("form.positiveInt"),
    }),
  ]).optional();

  return z.object({
    name: z.string().min(2, {
      message: t("form.nameMin2"),
    }),
    url: z.url({
      message: t("form.urlInvalid"),
    }),
    refreshCronExpression: z.string().refine(isValidCronExpression, {
      message: t("form.cronInvalid"),
    }).optional().or(z.literal('')),
    refreshMinutes: optionalPositiveInt,
    cleanMinutes: optionalPositiveInt,
  });
}

export const RssModify = () => {
  const { open, title, description, cancelLabel, actionLabel, onAction, closeRssModify, rssConfig } = useRssModifyStore();
  const { t } = useI18n();

  const formSchema = useMemo(() => makeFormSchema(t), [t]);

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: rssConfig?.name || "",
      url: rssConfig?.url || "",
      refreshCronExpression: rssConfig?.refreshCronExpression || "",
      refreshMinutes: rssConfig?.refreshMinutes?.toString() ?? "",
      cleanMinutes: rssConfig?.cleanMinutes?.toString() ?? "",
    },
  });

  function onSubmit(values: z.infer<typeof formSchema>) {
    console.log(values);
    let uuid : string
    if (rssConfig) {
      uuid = rssConfig.uuid;
    } else {
      uuid = uuidv4();
    }
    const updated: RssConfig = {
      ...(rssConfig ?? {uuid}),
      uuid,
      name: values.name,
      url: values.url,
      refreshCronExpression: values.refreshCronExpression ?? "",
      refreshMinutes: toOptionalInt(values.refreshMinutes),
      cleanMinutes: toOptionalInt(values.cleanMinutes),
    };
    onAction(updated);
    form.reset();
    closeRssModify();
  }

  useEffect(() => {
    if (!open) {
      form.clearErrors();
      return;
    }
    form.reset({
      name: rssConfig?.name ?? "",
      url: rssConfig?.url ?? "",
      refreshCronExpression: rssConfig?.refreshCronExpression ?? "",
      refreshMinutes: rssConfig?.refreshMinutes?.toString() ?? "",
      cleanMinutes: rssConfig?.cleanMinutes?.toString() ?? "",
    });
  }, [open, rssConfig, form]);

  return (
      <Dialog open={open} onOpenChange={closeRssModify}>
        <DialogContent className="sm:max-w-[425px]">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8" noValidate>
              <DialogHeader>
                <DialogTitle>{title}</DialogTitle>
                <DialogDescription>{description}</DialogDescription>
              </DialogHeader>

              <FormField
                  control={form.control}
                  name="name"
                  render={({field}) => (
                      <FormItem>
                        <FormLabel>{t("form.name")}</FormLabel>
                        <FormControl>
                          <Input placeholder={t("form.nameRssPlaceholder")} {...field} />
                        </FormControl>
                        <FormDescription>
                          {t("form.enterRssName")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />

              <FormField
                  control={form.control}
                  name="url"
                  render={({field}) => (
                      <FormItem>
                        <FormLabel>{t("form.url")}</FormLabel>
                        <FormControl>
                          <Input placeholder={t("form.urlPlaceholder")} {...field} />
                        </FormControl>
                        <FormDescription>
                          {t("form.enterRssUrl")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />

              <FormField
                  control={form.control}
                  name="refreshCronExpression"
                  render={({field}) => (
                      <FormItem>
                        <FormLabel>{t("form.cronLabel")}</FormLabel>
                        <FormControl>
                          <Input placeholder={t("form.cronPlaceholder")} {...field} />
                        </FormControl>
                        <FormDescription>
                          {t("form.enterCron")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />

              <FormField
                  control={form.control}
                  name="refreshMinutes"
                  render={({field}) => (
                      <FormItem>
                        <FormLabel>{t("form.refreshMinutesLabel")}</FormLabel>
                        <FormControl>
                          <Input
                              type="number"
                              min={1}
                              step={1}
                              placeholder={t("form.refreshMinutesPlaceholder")}
                              value={field.value ?? ""}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              name={field.name}
                              ref={field.ref}
                          />
                        </FormControl>
                        <FormDescription>
                          {t("form.enterRefreshMinutes")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />

              <FormField
                  control={form.control}
                  name="cleanMinutes"
                  render={({field}) => (
                      <FormItem>
                        <FormLabel>{t("form.cleanMinutesLabel")}</FormLabel>
                        <FormControl>
                          <Input
                              type="number"
                              min={1}
                              step={1}
                              placeholder={t("form.cleanMinutesPlaceholder")}
                              value={field.value ?? ""}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              name={field.name}
                              ref={field.ref}
                          />
                        </FormControl>
                        <FormDescription>
                          {t("form.enterCleanMinutes")}
                        </FormDescription>
                        <FormMessage/>
                      </FormItem>
                  )}
              />

              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline">{cancelLabel}</Button>
                </DialogClose>
                <Button type="submit">{actionLabel}</Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
  );
}
