import type { OpenAPIServer } from "fumadocs-openapi/server";
import type { OpenAPIPageProps_Spec } from "fumadocs-openapi/ui";
import { bannerOpenapi, searchneuOpenapi } from "@/lib/openapi";
import { OpenAPIPage } from "./api-page.client";

type APIPageProps = Omit<OpenAPIPageProps_Spec, "payload"> & {
  document: string;
};

/**
 * Loads the schema on the server and hands it to the client-side page, so
 * the generated MDX files can keep passing `document` and `operations`.
 */
function createAPIPage(server: OpenAPIServer) {
  return async function APIPage(props: APIPageProps) {
    const { bundled } = await server.getSchema(props.document);

    return (
      <OpenAPIPage
        {...props}
        payload={{ bundled, proxyUrl: server.options.proxyUrl }}
      />
    );
  };
}

export const BannerAPIPage = createAPIPage(bannerOpenapi);
export const SearchNeuAPIPage = createAPIPage(searchneuOpenapi);
