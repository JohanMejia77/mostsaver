# MostSaver

Descargador de contenido público de TikTok, Facebook, Instagram y X, de las
historias de Instagram y Facebook que la cuenta del visitante puede ver y de las
fotos de perfil de Instagram, en 30 idiomas.

## Desarrollo

```bash
bun install
MEDIA_ENGINE=mock bun dev
```

`MEDIA_ENGINE=mock` responde con datos simulados. Para descargar de verdad,
levanta Cobalt en local (ver `infra/README.md`) y define `COBALT_API_URL` y
`COBALT_API_KEY`.

## Pruebas

```bash
bun run test
bun run test:e2e
```

## Despliegue

Todo corre en un VPS con Docker Compose. La guía está en `infra/README.md`.

## Documentos

- Diseño: `docs/superpowers/specs/2026-11-12-mostsaver-design.md`
- Plan de la fase 1: `docs/superpowers/plans/2026-11-12-fase-1-web-cobalt.md`
